import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const source = read("../modules/team-search-state.js");
function createOwner() { const context = vm.createContext({}); vm.runInContext(source, context); return context.BizmindTeamSearchState.create(); }
test("Team search owner normalizes Arabic-locale query consistently", () => { const owner=createOwner(); assert.equal(owner.setQuery("  Regional SALES  "),"regional sales"); assert.equal(owner.getQuery(),"regional sales"); assert.equal(owner.setQuery(null),""); assert.equal(owner.setQuery(42),"42"); });
test("Team search owner keeps state private and instances isolated", () => { const first=createOwner(),second=createOwner(); first.setQuery("  فريق المبيعات "); assert.equal(first.getQuery(),"فريق المبيعات"); assert.equal(second.getQuery(),""); assert.deepEqual(Object.keys(first).sort(),["getQuery","reset","setQuery"]); });
test("Team search reset clears the owned query", () => { const owner=createOwner(); owner.setQuery("private query"); assert.equal(owner.reset(),true); assert.equal(owner.getQuery(),""); });
test("both HTML entry sources create the owner and Core renders through its read API", () => { for(const path of ["../index.html","../index.template.html"]){const html=read(path);assert.equal(html.includes("modules/team-search-state.js"),true);assert.equal(html.includes("const teamSearchStateController=window.BizmindTeamSearchState.create()"),true);assert.equal(html.includes("term=teamSearchStateController.getQuery()"),true);assert.equal(html.includes("state.teamSearch"),false);} });
