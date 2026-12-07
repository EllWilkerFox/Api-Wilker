'use strict';

/**
 * Persistencia opcional en Google Cloud Firestore.
 *
 * Variables:
 *   FIREBASE_SERVICE_ACCOUNT      JSON de la cuenta de servicio, o su base64
 *   FIREBASE_PROJECT_ID           alternativa a FIREBASE_SERVICE_ACCOUNT
 *   FIREBASE_CLIENT_EMAIL         alternativa a FIREBASE_SERVICE_ACCOUNT
 *   FIREBASE_PRIVATE_KEY          alternativa a FIREBASE_SERVICE_ACCOUNT
 *   GOOGLE_APPLICATION_CREDENTIALS ruta al JSON (alternativa)
 *   FIREBASE_COLLECTION           default: api_wilker
 *   FIREBASE_DOC                  default: state
 */

let firestore = null;
let initialized = false;
let enabled = false;

function normalizePrivateKey(value) {
  return String(value || '').replace(/\\n/g, '\n');
}

function readServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT_B64;
  if (raw) {
    let text = String(raw).trim();
    if (!text.startsWith('{')) text = Buffer.from(text, 'base64').toString('utf8');
    const parsed = JSON.parse(text);
    if (parsed.private_key) parsed.private_key = normalizePrivateKey(parsed.private_key);
    return parsed;
  }

  if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
    return {
      project_id: process.env.FIREBASE_PROJECT_ID,
      client_email: process.env.FIREBASE_CLIENT_EMAIL,
      private_key: normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY),
    };
  }

  return null;
}

function isEnabled() {
  return Boolean(
    process.env.FIREBASE_SERVICE_ACCOUNT ||
      process.env.FIREBASE_SERVICE_ACCOUNT_B64 ||
      (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS
  );
}

function init() {
  if (initialized) return firestore;
  initialized = true;
  enabled = isEnabled();
  if (!enabled) {
    console.log('[firebase] sin configurar: se usara data/db.json');
    return null;
  }

  try {
    const admin = require('firebase-admin');
    if (!admin.apps.length) {
      const serviceAccount = readServiceAccount();
      if (serviceAccount) {
        admin.initializeApp({
          credential: admin.credential.cert(serviceAccount),
          projectId: serviceAccount.project_id,
        });
      } else {
        admin.initializeApp();
      }
    }
    firestore = admin.firestore();
    firestore.settings({ ignoreUndefinedProperties: true });
    console.log('[firebase] Firestore conectado');
    return firestore;
  } catch (err) {
    enabled = false;
    console.error('[firebase] no se pudo iniciar:', err.message);
    return null;
  }
}

function docRef() {
  const db = init();
  if (!db) return null;
  const collection = process.env.FIREBASE_COLLECTION || 'api_wilker';
  const document = process.env.FIREBASE_DOC || 'state';
  return db.collection(collection).doc(document);
}

async function loadState() {
  const ref = docRef();
  if (!ref) return null;
  const snap = await ref.get();
  if (!snap.exists) return null;
  const data = snap.data() || {};
  if (typeof data.payload !== 'string') return null;
  const parsed = JSON.parse(data.payload);
  if (!parsed || !Array.isArray(parsed.users)) throw new Error('documento de Firestore invalido');
  return parsed;
}

async function saveState(state) {
  const ref = docRef();
  if (!ref) return false;
  const payload = JSON.stringify(state);
  // Limite de Firestore: 1 MiB por documento.
  if (Buffer.byteLength(payload, 'utf8') > 1024 * 1024) {
    throw new Error('el estado supera el limite de 1 MiB de Firestore');
  }
  const admin = require('firebase-admin');
  await ref.set({
    payload,
    version: 1,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  return true;
}

module.exports = { init, isEnabled, loadState, saveState };
