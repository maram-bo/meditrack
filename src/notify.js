// Simulation d'un service de notification (aucun appel réseau réel).
// VULN-04 : la clé est écrite en dur dans src/config.js (secret dans le code source).
const { API_KEY } = require('./config');

function notifyBooking(patientNom, medecinNom, date, heure) {
  const mode = API_KEY ? 'service' : 'local';
  console.log(`[notify:${mode}] RDV ${date} ${heure} : ${patientNom} -> ${medecinNom}`);
}

module.exports = { notifyBooking };
