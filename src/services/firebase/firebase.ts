import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore, type Firestore } from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';
import appletConfig from '../../../firebase-applet-config.json';

interface ResolvedFirebaseConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

const metaEnv = typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string> }).env ? (import.meta as { env: Record<string, string> }).env : {};

const resolvedConfig: ResolvedFirebaseConfig = {
  apiKey: metaEnv.VITE_FIREBASE_API_KEY || appletConfig.apiKey,
  authDomain: metaEnv.VITE_FIREBASE_AUTH_DOMAIN || appletConfig.authDomain,
  projectId: metaEnv.VITE_FIREBASE_PROJECT_ID || appletConfig.projectId,
  storageBucket: metaEnv.VITE_FIREBASE_STORAGE_BUCKET || appletConfig.storageBucket,
  messagingSenderId:
    metaEnv.VITE_FIREBASE_MESSAGING_SENDER_ID || appletConfig.messagingSenderId,
  appId: metaEnv.VITE_FIREBASE_APP_ID || appletConfig.appId,
  firestoreDatabaseId:
    metaEnv.VITE_FIREBASE_FIRESTORE_DATABASE_ID || appletConfig.firestoreDatabaseId,
};

export const isFirebaseConfigured = Boolean(
  resolvedConfig.apiKey &&
    resolvedConfig.projectId &&
    resolvedConfig.projectId !== 'remixed-project-id'
);

export const firebaseApp: FirebaseApp = getApps().length
  ? getApp()
  : initializeApp(resolvedConfig);

export const auth: Auth = getAuth(firebaseApp);

export const db: Firestore =
  resolvedConfig.firestoreDatabaseId && resolvedConfig.firestoreDatabaseId !== '(default)'
    ? getFirestore(firebaseApp, resolvedConfig.firestoreDatabaseId)
    : getFirestore(firebaseApp);

export const FIREBASE_STORAGE_BUCKET = resolvedConfig.storageBucket || '';
export const isStorageConfigured = Boolean(isFirebaseConfigured && FIREBASE_STORAGE_BUCKET);
export const storage: FirebaseStorage = getStorage(firebaseApp);

export const FIREBASE_PROJECT_ID = resolvedConfig.projectId;
export const FIRESTORE_DATABASE_ID = resolvedConfig.firestoreDatabaseId || '(default)';

let connectionChecked = false;

export async function testFirestoreConnection(): Promise<void> {
  if (connectionChecked || !isFirebaseConfigured) return;
  connectionChecked = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error(
        'Please check your Firebase configuration: Firestore client reported offline.'
      );
    }
  }
}

