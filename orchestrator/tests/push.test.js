jest.mock("axios");
const axios = require("axios");
const request = require("supertest");
const { app } = require("../src/app");
const { prisma } = require("../src/db");
const { notifyNewIncident } = require("../src/push");
const { adminToken, createUser, tokenFor } = require("./helpers");

const tokenOf = (name) => `ExponentPushToken[${name}]`;
const INCIDENT = { id: 42, severity: 12, useCase: "CU-01", srcIp: "203.0.113.7", hostname: "web-01" };

async function setPushToken(username, pushToken) {
  await prisma.user.update({ where: { username }, data: { pushToken } });
}

let admin;
beforeAll(async () => {
  admin = await adminToken();
});

beforeEach(async () => {
  await prisma.user.updateMany({ data: { pushToken: null } });
  axios.post.mockResolvedValue({ data: { data: [{ status: "ok" }] } });
});

afterEach(() => {
  process.env.PUSH_ENABLED = "";
  jest.restoreAllMocks();
  axios.post.mockReset();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("notifyNewIncident", () => {
  test("envia solo a admins y analistas activos con token", async () => {
    process.env.PUSH_ENABLED = "1";
    await createUser({ username: "push-analyst" });
    await createUser({ username: "push-auditor", role: "auditor" });
    await createUser({ username: "push-pending", status: "pending" });
    await createUser({ username: "push-disabled", status: "disabled" });
    await createUser({ username: "push-sintoken" });
    await setPushToken(process.env.AUTH_USER, tokenOf("admin"));
    for (const u of ["analyst", "auditor", "pending", "disabled"]) await setPushToken(`push-${u}`, tokenOf(u));

    await notifyNewIncident(INCIDENT);

    expect(axios.post).toHaveBeenCalledTimes(1);
    const [url, messages, options] = axios.post.mock.calls[0];
    expect(url).toBe("https://exp.host/--/api/v2/push/send");
    expect(options.timeout).toBeLessThanOrEqual(5000);
    expect(messages.map((m) => m.to).sort()).toEqual([tokenOf("admin"), tokenOf("analyst")].sort());
  });

  test("el mensaje lleva el id y no la IP ni el hostname", async () => {
    process.env.PUSH_ENABLED = "1";
    await setPushToken(process.env.AUTH_USER, tokenOf("admin"));

    await notifyNewIncident(INCIDENT);

    const [message] = axios.post.mock.calls[0][1];
    expect(message).toMatchObject({
      title: "Incidente #42",
      body: "Severidad crítica · Fuerza bruta",
      priority: "high",
      channelId: "incidents",
      data: { incidentId: 42 },
    });
    const text = JSON.stringify(message);
    expect(text).not.toContain(INCIDENT.srcIp);
    expect(text).not.toContain(INCIDENT.hostname);
  });

  test("severidad y tipo con los mismos umbrales que la app", async () => {
    process.env.PUSH_ENABLED = "1";
    await setPushToken(process.env.AUTH_USER, tokenOf("admin"));
    axios.post.mockResolvedValue({ data: {} });

    for (const [severity, useCase] of [[7, "CU-02"], [6, "CU-03"], [3, null]]) {
      await notifyNewIncident({ id: 1, severity, useCase });
    }

    expect(axios.post.mock.calls.map((c) => c[1][0].body)).toEqual([
      "Severidad alta · Malware",
      "Severidad media · Phishing",
      "Severidad baja · Incidente",
    ]);
  });

  test("sin PUSH_ENABLED no llama a la red", async () => {
    await setPushToken(process.env.AUTH_USER, tokenOf("admin"));
    await notifyNewIncident(INCIDENT);
    expect(axios.post).not.toHaveBeenCalled();
  });

  test("si nadie tiene token no llama a la red", async () => {
    process.env.PUSH_ENABLED = "1";
    await notifyNewIncident(INCIDENT);
    expect(axios.post).not.toHaveBeenCalled();
  });

  test("un error de red no lanza", async () => {
    process.env.PUSH_ENABLED = "1";
    await setPushToken(process.env.AUTH_USER, tokenOf("admin"));
    jest.spyOn(console, "error").mockImplementation(() => {});
    axios.post.mockRejectedValue(new Error("timeout of 5000ms exceeded"));

    await expect(notifyNewIncident(INCIDENT)).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });

  test("loguea los envios que Expo rechaza", async () => {
    process.env.PUSH_ENABLED = "1";
    await setPushToken(process.env.AUTH_USER, tokenOf("admin"));
    jest.spyOn(console, "error").mockImplementation(() => {});
    axios.post.mockResolvedValue({
      data: { data: [{ status: "error", message: "not registered", details: { error: "DeviceNotRegistered" } }] },
    });

    await notifyNewIncident(INCIDENT);

    expect(console.error).toHaveBeenCalledWith(expect.any(String), "not registered", "DeviceNotRegistered");
  });
});

describe("/me/push-token", () => {
  const stored = async (username) => (await prisma.user.findUnique({ where: { username } })).pushToken;

  test("sin token de sesion devuelve 401", async () => {
    expect((await request(app).put("/api/v1/me/push-token").send({ token: tokenOf("x") })).status).toBe(401);
    expect((await request(app).delete("/api/v1/me/push-token")).status).toBe(401);
  });

  test("PUT rechaza un token mal formado y guarda uno valido", async () => {
    const bad = await request(app).put("/api/v1/me/push-token").set("Authorization", `Bearer ${admin}`).send({ token: "abc" });
    expect(bad.status).toBe(422);

    const ok = await request(app)
      .put("/api/v1/me/push-token")
      .set("Authorization", `Bearer ${admin}`)
      .send({ token: tokenOf("cel") });
    expect(ok.status).toBe(204);
    expect(await stored(process.env.AUTH_USER)).toBe(tokenOf("cel"));
  });

  test("el mismo celular con otro usuario se lo saca al primero", async () => {
    await setPushToken(process.env.AUTH_USER, tokenOf("cel"));
    const other = await tokenFor({ username: "push-otro" });

    const resp = await request(app)
      .put("/api/v1/me/push-token")
      .set("Authorization", `Bearer ${other}`)
      .send({ token: tokenOf("cel") });

    expect(resp.status).toBe(204);
    expect(await stored("push-otro")).toBe(tokenOf("cel"));
    expect(await stored(process.env.AUTH_USER)).toBeNull();
  });

  test("DELETE lo deja en null", async () => {
    await setPushToken(process.env.AUTH_USER, tokenOf("cel"));
    const resp = await request(app).delete("/api/v1/me/push-token").set("Authorization", `Bearer ${admin}`);
    expect(resp.status).toBe(204);
    expect(await stored(process.env.AUTH_USER)).toBeNull();
  });

  test("GET /me y GET /users no exponen el token", async () => {
    await setPushToken(process.env.AUTH_USER, tokenOf("cel"));

    const me = await request(app).get("/api/v1/me").set("Authorization", `Bearer ${admin}`);
    expect(me.body.username).toBe(process.env.AUTH_USER);
    expect(me.body).not.toHaveProperty("pushToken");

    const users = await request(app).get("/api/v1/users").set("Authorization", `Bearer ${admin}`);
    expect(users.status).toBe(200);
    expect(users.body.every((u) => !("pushToken" in u))).toBe(true);
  });
});
