import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getFirestore as getAdminFirestore } from "firebase-admin/firestore";
import path from "path";
import fs from "fs";

// Load firebase config
let firebaseConfig = {};
try {
  // v12.0.3: GIỮ NGUYÊN dòng đọc theo process.cwd() này — Vercel dò dòng này để đóng gói tệp cấu hình vào function
  // (v11.20 đổi thành danh sách động nên Vercel không đóng gói → "Dịch vụ chưa được cấu hình đúng").
  const primaryPath = path.resolve(process.cwd(), "firebase-applet-config.json");
  // Tự host: tìm thêm cạnh server.cjs (cPanel có thể khởi động với thư mục làm việc khác)
  const here = typeof __dirname !== "undefined" ? __dirname : process.cwd();
  const candidates = [primaryPath, ...[process.env.APP_ROOT, here, path.dirname(here)].filter(Boolean)
    .map((d) => path.resolve(d, "firebase-applet-config.json"))];
  const configPath = candidates.find((f) => fs.existsSync(f)) || primaryPath;
  if (fs.existsSync(configPath)) {
    const rawConfig = fs.readFileSync(configPath, "utf8");
    firebaseConfig = JSON.parse(rawConfig);
    console.log("[Config] Loaded from file system at", configPath);
  } else {
    console.warn("[Config] firebase-applet-config.json not found at cwd, trying import fallback");
    firebaseConfig = { error: "Configuration missing" };
  }
} catch (err) {
  console.error("[Config] Critical error during load:", err.message);
  firebaseConfig = { error: err.message };
}

// Allow override from environment variable if provided
if (process.env.FIREBASE_CONFIG_JSON) {
  try {
    const envConfig = JSON.parse(process.env.FIREBASE_CONFIG_JSON);
    firebaseConfig = { ...firebaseConfig, ...envConfig };
    console.log("Applied FIREBASE_CONFIG_JSON from environment");
  } catch (err) {
    console.error("Failed to parse FIREBASE_CONFIG_JSON:", err);
  }
}

// Set environment variables for firebase-admin
if (firebaseConfig.projectId) {
  process.env.GOOGLE_CLOUD_PROJECT = firebaseConfig.projectId;
}

export { firebaseConfig };

let adminApp = null;
export function getAdminApp() {
  if (adminApp) return adminApp;
  
  const projectIdEnv = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;
  
  const projectId = projectIdEnv || firebaseConfig.projectId;

  if (projectId) {
    try {
      if (getApps().length === 0) {
        if (clientEmail && privateKey) {
          adminApp = initializeApp({
            credential: cert({
              projectId,
              clientEmail,
              privateKey: privateKey.replace(/\\n/g, '\n'),
            }),
            projectId
          });
          console.log(`[Firebase Admin] Initialized with Service Account for project: ${projectId}`);
        } else {
          adminApp = initializeApp({ 
            projectId: projectId 
          });
          console.warn(`[Firebase Admin] Initialized with Project ID ONLY (No Service Account) for: ${projectId}. Administrative tasks may fail.`);
        }
      } else {
        adminApp = getApps()[0];
      }
      return adminApp;
    } catch (e) {
      console.error("[Firebase Admin] Initialization failed:", e.message);
      return null;
    }
  }
  
  console.error("[Firebase Admin] Cannot initialize: No Project ID found in environment or config.");
  return null;
}

export { getAdminFirestore };

// Initialize Firestore Helper using REST API
const getDbId = () => firebaseConfig.firestoreDatabaseId || 'ai-studio-274cca7a-128b-4f84-92a2-6b79856d515b';

export const firestoreRest = {
  getDoc: async (collection, docId, idToken) => {
    const dbId = getDbId();
    const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${dbId}/documents/${collection}/${docId}`;
    const headers = { 'Content-Type': 'application/json' };
    if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
    
    const res = await fetch(url, { headers });
    if (res.status === 404) return { exists: false };
    
    const resText = await res.text();
    if (!res.ok) {
      let errorMessage = "Firestore REST error";
      try {
        const error = JSON.parse(resText);
        errorMessage = error.error?.message || errorMessage;
      } catch (pe) {
        errorMessage = resText.substring(0, 200);
      }
      throw new Error(errorMessage);
    }
    
    try {
      const data = JSON.parse(resText);
      return { exists: true, data: parseFirestoreFields(data.fields) };
    } catch (e) {
      throw new Error("Invalid response from Firestore: " + resText.substring(0, 100));
    }
  },
  
  setDoc: async (collection, docId, data, idToken) => {
    const dbId = getDbId();
    const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${dbId}/documents/${collection}/${docId}`;
    const headers = { 'Content-Type': 'application/json' };
    if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
    
    const body = { fields: encodeFirestoreFields(data) };
    const res = await fetch(url, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(body)
    });
    
    const resText = await res.text();
    if (!res.ok) {
      let errorMessage = "Firestore REST error";
      try {
        const error = JSON.parse(resText);
        errorMessage = error.error?.message || errorMessage;
      } catch (pe) {
        errorMessage = resText.substring(0, 200);
      }
      throw new Error(errorMessage);
    }
    // v10.3: JSON.parse an toàn
    try {
      return JSON.parse(resText);
    } catch (e) {
      return {};
    }
  },

  deleteDoc: async (collection, docId, idToken) => {
    const dbId = getDbId();
    const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${dbId}/documents/${collection}/${docId}`;
    const headers = { 'Content-Type': 'application/json' };
    if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
    
    const res = await fetch(url, { method: 'DELETE', headers });
    if (!res.ok && res.status !== 404) {
      const resText = await res.text();
      let errorMessage = "Firestore REST error";
      try {
        const error = JSON.parse(resText);
        errorMessage = error.error?.message || errorMessage;
      } catch (pe) {
        errorMessage = resText.substring(0, 200);
      }
      throw new Error(errorMessage);
    }
    return true;
  },

  // v11.20: đọc theo trang (300 tài liệu/lần, lặp nextPageToken) — trước đây chỉ lấy 20 tài liệu đầu tiên
  listDocs: async (collection, idToken, maxPages = 50) => {
    const all = [];
    let pageToken = '';
    for (let i = 0; i < maxPages; i++) {
      const { docs, next } = await firestoreRest.listDocsPage(collection, idToken, pageToken);
      all.push(...docs);
      if (!next) break;
      pageToken = next;
    }
    return all;
  },

  listDocsPage: async (collection, idToken, pageToken = '') => {
    const dbId = getDbId();
    const qs = new URLSearchParams({ pageSize: '300' });
    if (pageToken) qs.set('pageToken', pageToken);
    const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${dbId}/documents/${collection}?${qs}`;
    const headers = { 'Content-Type': 'application/json' };
    if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
    
    const res = await fetch(url, { headers });
    const resText = await res.text();
    
    if (!res.ok) {
      let errorMessage = `Firestore REST error (Status ${res.status})`;
      try {
        const error = JSON.parse(resText);
        errorMessage = error.error?.message || errorMessage;
      } catch (pe) {
        errorMessage = resText.substring(0, 200);
      }
      throw new Error(errorMessage);
    }
    
    try {
      const data = JSON.parse(resText);
      return {
        docs: (data.documents || []).map((doc) => ({
          id: doc.name.split('/').pop(),
          ...parseFirestoreFields(doc.fields)
        })),
        next: data.nextPageToken || '',
      };
    } catch (e) {
      throw new Error("Invalid response from Firestore list: " + resText.substring(0, 100));
    }
  }
};

// Helper to parse Firestore REST fields
export function parseFirestoreFields(fields) {
  if (!fields) return {};
  const result = {};
  try {
    for (const key in fields) {
      const valueObj = fields[key];
      if (!valueObj) continue;
      
      if ('stringValue' in valueObj) result[key] = valueObj.stringValue;
      else if ('integerValue' in valueObj) result[key] = parseInt(valueObj.integerValue);
      else if ('doubleValue' in valueObj) result[key] = valueObj.doubleValue;
      else if ('booleanValue' in valueObj) result[key] = valueObj.booleanValue;
      else if ('timestampValue' in valueObj) result[key] = valueObj.timestampValue;
      else if ('mapValue' in valueObj && valueObj.mapValue.fields) result[key] = parseFirestoreFields(valueObj.mapValue.fields);
      else if ('arrayValue' in valueObj) {
        result[key] = (valueObj.arrayValue.values || []).map((v) => {
          const temp = parseFirestoreFields({ temp: v });
          return temp.temp;
        });
      }
    }
  } catch (e) {
    console.warn("Error parsing Firestore fields:", e);
  }
  return result;
}

// Helper to encode Firestore REST fields
export function encodeFirestoreFields(data) {
  const fields = {};
  for (const key in data) {
    const val = data[key];
    if (typeof val === 'string') fields[key] = { stringValue: val };
    else if (typeof val === 'number') {
      if (Number.isInteger(val)) fields[key] = { integerValue: val.toString() };
      else fields[key] = { doubleValue: val };
    }
    else if (typeof val === 'boolean') fields[key] = { booleanValue: val };
    else if (val instanceof Date) fields[key] = { timestampValue: val.toISOString() };
    else if (Array.isArray(val)) {
      fields[key] = { arrayValue: { values: val.map(v => encodeFirestoreFields({ temp: v }).temp) } };
    }
    else if (typeof val === 'object' && val !== null) {
      fields[key] = { mapValue: { fields: encodeFirestoreFields(val) } };
    }
  }
  return fields;
}
