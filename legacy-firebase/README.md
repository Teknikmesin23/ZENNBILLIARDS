# Legacy Firebase Archive

This directory contains read-only backups of the previous Firebase/Firestore configuration and rules prior to migrating **ZENN BILLIARD** to **Supabase**:

- `firebase-applet-config.json` — previous Firebase project/client configuration
- `firebase-blueprint.json` — previous Firestore collection blueprint
- `firestore.rules` — previous Firestore security rules
- `firestore.rules.test.ts` — previous Firestore rules tests
- `security_spec.md` — previous Firebase security notes

No production Firestore data was exported or fabricated from this environment because the external Firebase database is not accessible from the workspace. If you want to migrate existing player records from Firebase, export them via the Firebase CLI / Google Cloud Firestore Export and import them into the corresponding Supabase tables defined in `/supabase/migrations/20261127000000_zenn_billiard_init.sql`.
