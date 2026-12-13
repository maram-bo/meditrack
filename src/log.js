// Journalisation structurée (JSON) avec identifiant de corrélation.
// Objectif : des logs exploitables pour tracer une attaque de bout en bout,
// SANS donnée personnelle en clair. On ne journalise jamais l'e-mail ; pour
// compter les tentatives par compte, on journalise un condensé non réversible.
const crypto = require('crypto');

// Condensé court et non réversible d'un e-mail (jamais l'e-mail en clair).
function hashEmail(email) {
  if (!email) return undefined;
  return crypto.createHash('sha256').update(String(email)).digest('hex').slice(0, 12);
}

// Adresse IP de l'appelant (derrière un reverse proxy : X-Forwarded-For).
function clientIp(req) {
  if (!req) return undefined;
  return (req.get && req.get('x-forwarded-for')) || (req.socket && req.socket.remoteAddress);
}

// Écrit un événement structuré JSON sur stdout (récupéré par les journaux Docker).
function logEvent(req, event, extra = {}) {
  console.log(JSON.stringify({
    ts: new Date().toISOString(),
    level: 'info',
    event,
    correlationId: req && req.correlationId,
    ip: clientIp(req),
    ...extra,
  }));
}

module.exports = { logEvent, hashEmail };