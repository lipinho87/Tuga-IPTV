const test = require("node:test");
const assert = require("node:assert/strict");
const { createVault, createKeys } = require("../vault.js");

const settings = {
  mac: "02:AA", key: "123456", trialInstallAt: 5, language: "en", activeId: "a",
  playlists: [{ id: "a", type: "xtream", server: "http://tv.example", username: "ana", password: "segredo-ção" }],
  favorites: ["http://tv.example/live/ana/segredo-ção/1.ts"]
};
const newVault = async () => { const keys = await createKeys(); return createVault(async () => keys); };

test("hides playlists and addresses, and reads them back", async () => {
  const vault = await newVault();
  const saved = JSON.parse(JSON.stringify(await vault.sealSettings(settings)));
  assert.deepEqual(Object.keys(saved).sort(), ["key", "language", "mac", "sealed", "trialInstallAt"]);
  assert.deepEqual(await vault.openSettings(saved), settings);
});

test("reads settings saved before the vault existed", async () => {
  assert.deepEqual(await (await newVault()).openSettings(settings), settings);
});

test("keeps the device identity when the keys are lost", async () => {
  const saved = await (await newVault()).sealSettings(settings);
  assert.deepEqual(await (await newVault()).openSettings(saved), { mac: "02:AA", key: "123456", trialInstallAt: 5, language: "en" });
});

test("fails instead of forgetting the playlists when the keys cannot be read", async () => {
  const saved = await (await newVault()).sealSettings(settings);
  await assert.rejects(createVault(async () => { throw new Error("db"); }).openSettings(saved), /db/);
});

test("seals large catalogues and gives them private, stable names", async () => {
  const vault = await newVault();
  const text = "canal ção ".repeat(200000);
  assert.equal(await vault.open(await vault.seal(text)), text);
  const name = await vault.nameFor("segredo");
  assert.equal(name, await vault.nameFor("segredo"));
  assert.notEqual(name, await (await newVault()).nameFor("segredo"));
});
