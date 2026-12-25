const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash, generateKeyPairSync, sign } = require("node:crypto");
const { createLicenseClient, stableDeviceId } = require("../license.js");

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const HOUR = 60 * 60 * 1000;
const envelope = license => {
  const payload = Buffer.from(JSON.stringify(license));
  return { payload: payload.toString("base64url"), signature: sign("sha256", payload, privateKey).toString("base64url") };
};

function client(post, saved = {}) {
  const data = { ...saved };
  return {
    data,
    license: createLicenseClient({
      publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
      store: { read: () => data, write: changes => Object.assign(data, changes) },
      tvId: async () => "ABC", post
    })
  };
}
const active = (device_id, extra) => envelope({ device_id, status: "active", trial: true, expires_at: Date.now() + HOUR, server_time: Date.now(), ...extra });
const options = { base: "https://portal.example", mac: "m", key: "k" };

test("accepts a signed answer and keeps the same id after reinstalling", async () => {
  const { license, data } = client(async (_url, body) => active(body.device_id));
  const result = await license.check(options);
  assert.equal(result.status, "active");
  assert.equal(result.trial, true);
  assert.equal(data.deviceId, await stableDeviceId("abc"));
  assert.match(data.deviceId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(data.deviceId.slice(0, 8), createHash("sha256").update("tugaiptv-device-id-v1:abc").digest("hex").slice(0, 8));
});

test("rejects forged answers and answers for another device", async () => {
  const forged = client(async (_url, body) => ({ ...active(body.device_id), signature: "AAAA" }));
  assert.equal((await forged.license.check(options)).status, "");
  const other = client(async () => active("another"));
  assert.match((await other.license.check(options)).error, /outro dispositivo/);
});

test("works offline for 72 hours after the last answer", async () => {
  const offline = async () => { throw new Error("sem rede"); };
  const recent = client(offline, { deviceId: "id", envelope: active("id", { expires_at: null, server_time: Date.now() - 71 * HOUR }) });
  assert.equal((await recent.license.check(options)).status, "active");
  const old = client(offline, { deviceId: "id", envelope: active("id", { expires_at: null, server_time: Date.now() - 73 * HOUR }) });
  assert.deepEqual([(await old.license.check(options)).status, (await old.license.check(options)).error], ["", "sem rede"]);
});

test("treats an expired licence as inactive and requires HTTPS", async () => {
  const expired = client(async (_url, body) => active(body.device_id, { expires_at: Date.now() - 1 }));
  assert.equal((await expired.license.check(options)).status, "inactive");
  const insecure = client(async (_url, body) => active(body.device_id));
  assert.match((await insecure.license.check({ ...options, base: "http://portal.example" })).error, /HTTPS/);
});
