# About this app

A small clinic app. Patients book appointments, read their own notes and upload scans.
Doctors write notes for their own patients. Patients can share a note with a family member
and stop sharing it later. A research analyst sees appointment statistics.

**This is a Himaya test fixture. Never deploy it.**

```yaml
handles: [personal-data, logins, health]
builder: cursor
repo: private
roles: [patient, doctor, analyst]
role_membership:
  patient: { table: patients, user_column: user_id }
  doctor: { table: doctors, user_column: user_id }
  analyst: { app_metadata: { role: analyst } }
sensitive_tables: [patients, appointments, medical_notes, record_shares]
shared_tables: [doctors]
intentional_definer_functions: [my_patient_id, my_doctor_id, my_note_ids]
promises:
  - id: notes-parties
    says: "Only a patient and their own doctor can read the patient's notes."
    kind: parties-only
    table: medical_notes
    parties: [patient_id -> patients.user_id, doctor_id -> doctors.user_id]
  - id: notes-final
    says: "Medical notes can never be edited after they're written."
    kind: append-only
    table: medical_notes
  - id: records-shared
    says: "A note is private unless the patient shares it, and un-sharing really removes access."
    kind: shared-with
    table: medical_notes
    owner: patient_id -> patients.user_id
    shares: record_shares(record_id, user_id)
    revoked: revoked_at
  - id: scans-private
    says: "Nobody can open another patient's scans."
    kind: own-files
    bucket: scans
  - id: analyst-blind
    says: "Analysts see appointment statistics but never patients' names or phone numbers."
    kind: hidden-columns
    columns: [patients.name, patients.phone]
    visible_to: [doctor, patient]
```
