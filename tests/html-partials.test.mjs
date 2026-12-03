import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assembleIndex, PROFILE_MODAL_PARTIAL_TOKEN } from "../scripts/assemble-html.mjs";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const template = read("../index.template.html"), partial = read("../partials/profile-modal.html"), generated = read("../index.html");
test("profile modal partial assembles to the checked-in static entry point exactly", () => { assert.equal(template.split(PROFILE_MODAL_PARTIAL_TOKEN).length - 1, 1); assert.equal(assembleIndex(template, partial), generated); });
test("profile modal keeps its stable root, dialog semantics, and DOM identifiers", () => {
 assert.match(partial, /^<div id="profileModal"/); assert.match(partial, /role="dialog"/); assert.match(partial, /aria-modal="true"/); assert.match(partial, /aria-labelledby="profileModalTitle"/);
 for (const id of ["profileModal","profileModalTitle","profileModalSubtitle","profileModalClose","profileModalAvatar","profilePhotoBtn","profilePhotoStatus","profilePhotoApprove","profilePhotoCancel","profileDisplayName","profileUsername","profileBio","profileSaveBtn","profileModalCancel","profileReadOnlyNote"]) assert.match(partial, new RegExp('\\bid="'+id+'"'));
});
test("assembled entry point contains no unresolved HTML partial markers", () => { assert.doesNotMatch(generated, /@html-partial:/); assert.match(generated, /<div id="profileModal"/); });
