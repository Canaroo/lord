/**
 * World leaderboards: the Firebase web config of the "beat-frets" project (public by design;
 * access is controlled by firestore.rules). Set it to null to switch world boards off.
 */
export const FIREBASE_CONFIG: Record<string, string> | null = {
  apiKey: 'AIzaSyCWTWhI0TzEYxLjYegIMf85W1k_98AnMQs',
  authDomain: 'beat-frets.firebaseapp.com',
  projectId: 'beat-frets',
  storageBucket: 'beat-frets.firebasestorage.app',
  messagingSenderId: '315986848448',
  appId: '1:315986848448:web:945d5254fb663609b09b25',
};
