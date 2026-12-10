import { HomeError } from "./home.js";

export const OPENAI_SIGN_IN_REQUIRED = "Войдите в OpenAI на устройстве сотрудника: OpenStrudel → Настройки → Аккаунты. История сохранена; после входа повторите сообщение.";

export class AccountUnavailableError extends HomeError {
  constructor(readonly reason: "sign_in_required" | "limits" | "login_pending" | "unavailable") {
    super({
      sign_in_required: OPENAI_SIGN_IN_REQUIRED,
      limits: "Лимит подключённых аккаунтов OpenAI закончился. Дождитесь обновления лимита или выберите другой аккаунт в OpenStrudel → Настройки → Аккаунты.",
      login_pending: "Завершите вход в OpenAI в OpenStrudel → Настройки → Аккаунты, затем повторите сообщение.",
      unavailable: "OpenAI пока не отвечает. Аккаунт сохранён, повторный вход не нужен. Попробуйте позже.",
    }[reason], reason === "unavailable" ? 503 : 409);
  }
}

export class ModelCapacityError extends Error {
  constructor(message = "Selected model is at capacity. Please try a different model.") {
    super(message);
    this.name = "ModelCapacityError";
  }
}

const CAPACITY_CODEX_ERRORS = new Set(["serverOverloaded", "policyCapacityUnavailable", "flexUnavailable"]);
const CAPACITY_ERROR_RE = /selected model is at capacity|model is at capacity|capacity is unavailable|server[_ ]is[_ ]overloaded|overloaded_error/i;

/** Recognizes upstream model-capacity errors (distinct from account quota limits). */
export function isModelCapacityError(error: unknown): boolean {
  if (error instanceof ModelCapacityError) return true;
  if (error && typeof error === "object" && !(error instanceof Error)) {
    const info = (error as { codexErrorInfo?: unknown }).codexErrorInfo;
    if (typeof info === "string" && CAPACITY_CODEX_ERRORS.has(info)) return true;
    const text = [
      (error as { message?: unknown }).message,
      (error as { additionalDetails?: unknown }).additionalDetails,
    ].filter((part): part is string => typeof part === "string").join(" ");
    return CAPACITY_ERROR_RE.test(text);
  }
  const message = error instanceof Error ? error.message : String(error);
  return CAPACITY_ERROR_RE.test(message);
}

export function isOpenAIAuthenticationError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /unauthorized|\b401\b|invalid_grant|refresh_token_(?:expired|reused|invalidated)|authentication required|refresh token.{0,160}(?:expired|already used|revoked|invalidated)|(?:expired|revoked|invalid) access token/i.test(message);
}

export function openAILoginError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/address already in use|EADDRINUSE|port.*(?:busy|in use)/i.test(message)) {
    return "Другой вход в OpenAI уже открыт на этом Mac. Завершите или отмените его и попробуйте ещё раз.";
  }
  return "Не удалось завершить вход в OpenAI. Проверьте соединение и попробуйте ещё раз.";
}
