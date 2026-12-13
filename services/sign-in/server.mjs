import { request } from "node:https";
import { createHash, createHmac, createPrivateKey, randomBytes, randomInt, sign, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const random = () => randomBytes(32).toString("hex");
const digest = value => createHash("sha256").update(value).digest();

const proofFor = (privateKey, purpose, pin, expires, key) => {
  const message = Buffer.from(`openstrudel-${purpose}-v1:${pin}:${expires}:${key}`);
  return expires + "." + sign(null, message, privateKey).toString("base64url");
};

// Only the approved Home sees a hash of the address. It authenticates the signer and returns a revocable grant ID.
function lookup(home, privateKey, address, time) {
  const key = digest(address).toString("hex");
  const proof = proofFor(privateKey, "lookup", home.keyPin, time + 30_000, key);
  return new Promise(resolve => {
    const req = request({hostname:home.host, port:home.port, method:"POST", path:"/auth/member", agent:false,
      rejectUnauthorized:false, signal:AbortSignal.timeout(4500)}, res => {
      let body = "";
      res.on("data", chunk => { if (body.length < 512) body += chunk; });
      res.on("error", () => resolve(null));
      res.on("end", () => {
        try {
          const reader = JSON.parse(body).reader;
          resolve(res.statusCode === 200 && /^[a-f0-9]{32}$/.test(reader) ? {...home,reader} : null);
        } catch { resolve(null); }
      });
    });
    req.on("error", () => resolve(null));
    // Homes use self-signed TLS. Pin the public key before writing the authorization headers.
    req.on("socket", socket => socket.once("secureConnect", () => {
      const cert = socket.getPeerX509Certificate();
      if (!cert || digest(cert.publicKey.export({type:"spki",format:"der"})).toString("hex") !== home.keyPin) {
        req.destroy(); resolve(null); return;
      }
      req.setHeader("authorization","Bearer " + key);
      req.setHeader("x-openstrudel-email-proof",proof);
      req.end();
    }));
  });
}

// An address can only get links for Homes where it has access. A successful verification consumes the code.
export function createSignIn({ email, homes, privateKey }, send, now = Date.now) {
  const pending = new Map(), sent = new Map();
  const requestKey = randomBytes(32);
  const challengeFor = (address, attempt) => typeof attempt === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(attempt)
    ? createHmac("sha256",requestKey).update(JSON.stringify([address,attempt])).digest("hex")
    : null;
  let requests = [];
  function issue(address, challenge, allowed, time) {
    if (!allowed.length) return;
    const history = (sent.get(address) ?? []).filter(t => t > time - 3_600_000);
    if (history.length >= 10 || time - history.at(-1) < 60_000) return;
    sent.set(address,[...history,time]);
    const code = String(randomInt(1_000_000)).padStart(6,"0");
    for (const [id,entry] of pending) if (entry.address === address || entry.expires <= time) pending.delete(id);
    pending.set(challenge,{address,allowed,hash:digest(challenge+code),expires:time+600_000,attempts:5});
    send(address,code).catch(() => {
      pending.delete(challenge);
      console.error("Email delivery failed");
    });
  }
  return {
    start(value, attempt) {
      const address = value.trim().toLowerCase();
      // Retrying a lost response must resume the same challenge, even for an unknown address.
      // The client cannot choose the challenge. A fresh request on another phone stays independent.
      const time = now();
      const challenge = challengeFor(address, attempt) ?? random();
      if (pending.get(challenge)?.expires > time) return challenge;
      if (address === email) issue(address,challenge,homes,time);
      else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
        requests = requests.filter(t => t > time - 60_000);
        if (requests.length < 40) {
          requests.push(time);
          Promise.all(homes.filter(h=>h.members).map(h=>lookup(h,privateKey,address,time)))
            .then(results => issue(address,challenge,results.filter(Boolean),time)).catch(()=>{});
        }
      }
      return challenge;
    },
    verify(challenge,code,attempt) {
      const entry = pending.get(challenge);
      if (!entry || entry.expires <= now() || entry.attempts <= 0) return null;
      if ((attempt !== undefined || entry.receipt) && challengeFor(entry.address, attempt) !== challenge) return null;
      if (typeof code !== "string" || !/^\d{6}$/.test(code) || !timingSafeEqual(entry.hash,digest(challenge+code))) {
        entry.attempts--;
        return null;
      }
      // A dropped reply on the original phone can only recover the very same
      // one-use grants. Never sign another set or extend their lifetime.
      if (entry.receipt) return entry.receipt;
      const expires = now() + 180_000;
      const receipt = entry.allowed.map(({host,port,name,pin,keyPin,reader}) => {
        const key = random();
        const purpose = reader ? "reader-"+reader : "owner";
        const proof = proofFor(privateKey,purpose,keyPin,expires,key) + (reader ? "."+reader : "");
        const query = new URLSearchParams({host,port:String(port),name,pin,keyPin,key});
        return {url:"openstrudel://connect?"+query,proof};
      });
      if (attempt === undefined) pending.delete(challenge);
      else {
        entry.receipt = receipt;
        entry.expires = Math.min(entry.expires, expires);
      }
      return receipt;
    }
  };
}

async function deliver(apiKey, from, email, code) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(12_000),
    headers: { authorization: "Bearer " + apiKey, "content-type": "application/json" },
    body: JSON.stringify({from, to:[email], subject:"Your OpenStrudel sign-in code",
      text: `${code} is your OpenStrudel sign-in code. It expires in 10 minutes.\n\nEnter it only in OpenStrudel on your device. If you did not request this, ignore this email.`})
  });
  if (!response.ok) throw new Error("Delivery failed");
}

export function signInServer(auth) {
  return createServer({requestTimeout: 15_000}, async (req, res) => {
    const reply = (status, data) => {
      res.writeHead(status, {"cache-control":"no-store", "content-type":"application/json"});
      res.end(JSON.stringify(data));
    };
    if (req.method !== "POST" || !["/start", "/verify"].includes(req.url)) return reply(404, {});
    if (req.headers["content-type"]?.split(";")[0] !== "application/json") return reply(415, {});
    try {
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1024) return reply(413, {});
      }
      const input = JSON.parse(body);
      if (req.url === "/start") {
        if (typeof input?.email !== "string" || input.email.length > 254) return reply(400, {});
        return reply(202, { challenge: auth.start(input.email, input.attempt) });
      }
      const homes = auth.verify(input?.challenge, input?.code, input?.attempt);
      return homes ? reply(200, { homes }) : reply(401, {});
    } catch { reply(400, {}); }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cfg = JSON.parse(readFileSync("/run/secrets/sign-in.json", "utf8"));
  const privateKey = createPrivateKey(cfg.privateKey);
  if (privateKey.asymmetricKeyType !== "ed25519" || !cfg.homes?.length || !cfg.email || !cfg.resendKey) throw new Error("Invalid sign-in configuration");
  const auth = createSignIn({ ...cfg, privateKey }, (email, code) => deliver(cfg.resendKey, cfg.from, email, code));
  signInServer(auth).listen(8080, "0.0.0.0");
}
