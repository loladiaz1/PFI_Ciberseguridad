// Notificaciones push (Expo Push -> FCM) al crear un incidente nuevo.
//
// Se suma al refresco de la lista en la app, no lo reemplaza: si la push
// falla, no puede romper nada. notifyNewIncident nunca lanza.
//
// Contenido minimo a proposito: el mensaje pasa por los servidores de Expo y
// de Google, asi que solo lleva el numero, la severidad y el tipo. Nada de
// IP, hostname, remitente ni asunto (minimizacion de datos, Ley 25.326 art. 4).
// El detalle se ve en la app, con sesion.
const axios = require("axios");
const { prisma } = require("./db");
const { TAGS, USE_CASE_TAG } = require("./closure");

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
// Los auditores son solo lectura: no reciben avisos para actuar.
const RECIPIENT_ROLES = ["admin", "analyst"];

// Mismos umbrales que la app (AppMicroSOAR/utils/severity.ts).
function severityLabel(severity) {
  if (severity >= 12) return "crítica";
  if (severity >= 7) return "alta";
  if (severity >= 4) return "media";
  return "baja";
}

async function notifyNewIncident(incident) {
  if (process.env.PUSH_ENABLED !== "1") return;
  try {
    const users = await prisma.user.findMany({
      where: { status: "active", role: { in: RECIPIENT_ROLES }, pushToken: { not: null } },
      select: { pushToken: true },
    });
    if (users.length === 0) return;

    const type = TAGS[USE_CASE_TAG[incident.useCase]] ?? "Incidente";
    const messages = users.map(({ pushToken }) => ({
      to: pushToken,
      title: `Incidente #${incident.id}`,
      body: `Severidad ${severityLabel(incident.severity)} · ${type}`,
      priority: "high",
      sound: "default",
      channelId: "incidents",
      data: { incidentId: incident.id },
    }));

    const resp = await axios.post(EXPO_PUSH_URL, messages, { timeout: 5000 });
    // Expo responde 200 aunque falle algun envio: el error viene por mensaje
    // (por ejemplo DeviceNotRegistered si desinstalaron la app).
    for (const ticket of resp.data?.data ?? []) {
      if (ticket.status === "error") console.error("Push rechazada por Expo:", ticket.message, ticket.details?.error ?? "");
    }
  } catch (err) {
    console.error("No se pudo enviar la push:", err.message);
  }
}

module.exports = { notifyNewIncident };
