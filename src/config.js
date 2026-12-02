// Configuration centrale de l'application.


// Clé du service de notification 
const API_KEY = 'FAKE_API_KEY_DO_NOT_USE_123456'; // VULN-04 : clé factice écrite en dur

// Secret de signature des JWT : obligatoire, aucune valeur par défaut
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error("JWT_SECRET n'est pas défini : renseignez-le dans .env (voir .env.example)");
}

module.exports = { API_KEY, JWT_SECRET };
