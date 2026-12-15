// Admin authentication layer. Load only on pages that expose admin-only controls.
(function initializeAdminFirebase() {
  if (!window.firebaseApp) {
    throw new Error("Firebase app must load before the admin layer.");
  }

  // Do not create a second Auth service when a page is re-initialized.
  if (window.auth) return;

  window.auth = window.firebaseApp.auth();
})();
