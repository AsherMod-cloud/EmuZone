// Public Firestore data layer. This intentionally does not initialize Firebase Auth.
(function initializePublicFirebase() {
  if (!window.firebaseApp) {
    throw new Error("Firebase app must load before the public data layer.");
  }

  // Be safe if this script is included more than once by a cached page.
  if (window.db && window.gamesRef && window.roadmapRef) return;

  const db = window.firebaseApp.firestore();
  window.db = db;
  window.gamesRef = db.collection("games");
  window.roadmapRef = db.collection("roadmap");
})();
