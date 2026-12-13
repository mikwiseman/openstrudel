import { readFileSync } from "node:fs";
import vm from "node:vm";
import { expect, it } from "vitest";

const now = Date.parse("2026-12-13T21:00:00Z");
function news() {
  const page = vm.createContext({});
  vm.runInContext(readFileSync("public/news-feed.js","utf8"), page);
  return page.StrudelNews;
}
function event(id: string, age: number, telegram = "card", change = "") {
  return { id: id + "-" + age, conversationId:"desk", createdAt:new Date(now - age * 3600000).toISOString(),
    story:{id, title:id, summary:"From the studio", telegram, change, topics:["Tests"], sources:[{title:"Source desk"}]} };
}

it("limits Top to five real events in the last day, with alerts first and no resurfacing stale edits", () => {
  const desk = news();
  const messages = [event("old", 48,"alert"),event("old",0,"alert"),event("new",1,"off"),event("future",-1),
    ...Array.from({length:7},(_,i) => event("item" + i, i+1)),event("release",22,"alert")];
  const list = desk.timeline(messages.reverse());
  expect(list).toHaveLength(11);
  expect(desk.highlights(list, now).map((m:any)=>m.story.id)).toEqual(["release","item0","item1","item2","item3"]);
});

it("keeps developments, source search and independent stories from separate news desks", () => {
  const desk = news();
  const a = event("report",45,"alert");
  const b = event("report",1,"off","Updated benchmark");
  b.story.title = "Latest report";
  const list = desk.timeline([a, b, {...a,conversationId:"other"}]);
  expect(list).toHaveLength(2);
  expect(list[0].story.title).toBe("Latest report");
  expect(desk.highlights(list,now)).toHaveLength(1);
  expect(desk.matches(list[0].story,"sOuRce desk")).toBe(true);
  expect(desk.matches(list[0].story,"benchmark")).toBe(true);
  expect(desk.matches(list[0].story,"elsewhere")).toBe(false);
});

it("finds separate words in any order across Russian and English topics, numbers and sources", () => {
  const desk = news();
  const story = {...event("Новая модель",1).story, change:"Higher throughput",
    sources:[{title:"Релиз", url:"https://studio.example.com/article"}], numbers:[{value:"128k",label:"Context"}]};
  expect(desk.matches(story,"РЕЛИЗ, 128k модель")).toBe(true);
  expect(desk.matches(story,"Studio throughput")).toBe(true);
  expect(desk.matches(story,"release 128k")).toBe(false);
});
