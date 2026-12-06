# Treow Clinic API (v1)

Base URL: `/api/v1`  
Auth: `Authorization: Bearer <accessToken>`  
Optional clinic switch: `X-Clinic-Id: <clinicId>`

## Auth

| Method | Path | Body | Notes |
|--------|------|------|-------|
| POST | `/auth/login` | `{ email, password, clinicSlug? }` | Returns `accessToken` |
| DELETE | `/auth/login` | — | Logout (Bearer required) |
| GET | `/auth/me` | — | Current user + clinic |

**Demo:** `alex@northbank.example` (owner) · `jordan@northbank.example` (practitioner) · `reception@northbank.example` — password `treow-demo`

| GET | `/clinic/profile` | Clinic brand (name, address, phone, email, colour, logo flags) |
| PATCH | `/clinic/profile` | Owner: update brand fields |
| GET | `/clinic/logo` | Authenticated clinic logo bytes (staff) |
| POST | `/clinic/logo` | Owner: multipart `logo` upload (PNG/JPEG/WebP/SVG, max 2MB) |
| DELETE | `/clinic/logo` | Owner: remove clinic logo |
| GET | `/public/clinics/:slug/logo` | Public clinic logo bytes |
| GET | `/clinic/booking` | Online booking policy (notice, deposits) |
| PATCH | `/clinic/booking` | Owner: update booking policy |
| GET | `/clinic/patient-emails` | Patient email automation settings (reminder / thank-you / review / no-show) |
| PATCH | `/clinic/patient-emails` | Owner: update patient email automation |
| POST | `/public/deposits` | `{ token }` start deposit checkout (manage token required; stripe returns URL) |

## Patients

| GET | `/patients?q=&take=` | Search / list (name tokens, email, phone, NHS number) |
| POST | `/patients` | Create `{ firstName, lastName, email?, phone?, dateOfBirth?, nhsNumber?, alerts?, gpName?, gpPractice?, gpEmail? }` |
| GET | `/patients/:id` | Profile + booking timeline (note **metadata only**, no clinical bodies). **PRACTITIONER:** diary relationship required; invoices stripped; own-diary appointments/notes only |
| GET | `/patients/:id?prep=1&source=` | Prep pack (logs `prep_opened`). Reception: bookings/alerts only. Clinicians: note stubs; bodies load on expand |
| POST | `/patients/:id` | Clinician: `{ action: "note_expanded", noteId, source? }` — returns note sections + audits disclosure |
| PATCH | `/patients/:id` | Update profile fields (blank email/DOB cleared to null). Practitioners: own-diary patients only |
| DELETE | `/patients/:id` | **OWNER/RECEPTION** — blocked if signed notes / upcoming appts; `?force=1` owner only |
| POST | `/patients/:id/consents` | `{ type, granted, method }` — practitioners: own-diary patients only |

Staff booking: Calendar empty cell → book sheet with patient lookup (`/app/calendar`). New patients use the same first-time intake as online booking (name, email, phone, reason, privacy + recording consents). Directory create/edit: `/app/patients`.

## Appointments

| GET | `/appointments?from=&to=&practitionerId=` | Calendar range (includes `room`). **PRACTITIONER:** forced to own diary (client `practitionerId` ignored) |
| POST | `/appointments` | Create `{ patientId, practitionerId, appointmentTypeId, startsAt, durationMinutes?, feeCents?, notes? }` — conflict + hours/block checked; optional invoice; patient confirmation + clinic inbox notify |
| GET | `/appointments/:id` | Detail + visit pointers (no note bodies / transcripts). Peer-diary practitioners: patient contact/alerts/DOB/booking notes redacted |
| PATCH | `/appointments/:id` | Schedule changes (`startsAt`, `durationMinutes`, `appointmentTypeId`, `CANCELLED`, `NO_SHOW`): **OWNER/RECEPTION only**. Fees: OWNER/RECEPTION. Notes: any staff. Practitioners cannot modify the diary. Reschedule/cancel email+SMS the patient and email the practitioner. |
| GET | `/slots?appointmentTypeId=&practitionerId=&durationMinutes=&days=` | Staff open slots (honours weekly hours + blocks) |

## Calendar feed (phone)

| GET | `/calendar/feed` | Practitioner (own diary): subscribe URLs (`https` + `webcal`) |
| POST | `/calendar/feed` | Rotate feed token (invalidates old phone subscriptions) |
| GET | `/calendar/feed/:token.ics` | Public ICS feed (secret token; no Bearer) — Apple / Google / Outlook |

UI: Calendar → **Phone calendar**. Read-only sync of upcoming appointments (not two-way Google OAuth).

## Blocks (diary unavailable)

| GET | `/blocks?from=&to=&practitionerId=` | List blocked periods |
| POST | `/blocks` | `{ practitionerId, date: YYYY-MM-DD, startMinute?, endMinute?, reason? }` — omit minutes for all-day |
| DELETE | `/blocks/:id` | Remove block |

Blocks remove time from online + staff slot search.

## Patient self-serve

| GET | `/public/manage?token=&slots=1` | Appointment (+ optional slots) via signed link |
| POST | `/public/manage` | `{ action: "cancel"\|"reschedule", token, startsAt? }` — needs ≥24h notice by default (`cancelMinNoticeHours`) |

Manage links are emailed/SMS’d on confirmation and reminders. UI: `/book/manage/[token]`.

## Rooms (resources)

| GET | `/rooms` | List treatment rooms / couches |
| POST | `/rooms` | Create `{ name, locationId?, colour? }` |
| PATCH | `/rooms/:id` | Update / deactivate |

Bookings conflict-check **practitioner and room**. Online book auto-picks the first free room.

## Team (practitioners)

| GET | `/team` | Practitioners + weekly availability + registration |
| POST | `/team` | Owner: add practitioner `{ email, name, password, displayName, colour?, professionalTitle?, registrationBody?, registrationNumber?, availability? }` |
| PATCH | `/team/:id` | Owner (anyone) or practitioner (self): `{ displayName?, colour?, professionalTitle?, registrationBody?, registrationNumber? }` — `active` owner-only |
| PUT | `/team/:id/availability` | Owner (anyone) or practitioner (self): replace weekly rules `{ rules: [{ dayOfWeek, startMinute, endMinute }] }` |

Default new clinician hours: Mon–Fri 09:00–17:00. UI: `/app/team` (owners + practitioners). Leave/blocked time uses `/blocks`.

## Staff pay (owner)

| GET | `/team/pay?month=YYYY-MM` | Month summary per practitioner (sessions, due) |
| GET | `/team/pay?month=YYYY-MM&format=csv` | Same as CSV download |
| GET | `/team/:id/pay` | Current pay terms + rate history |
| PUT | `/team/:id/pay` | Upsert rate card `{ employmentType, payMode, sessionRateCents?, dayRateCents?, feeSharePercent?, effectiveFrom?, notes? }` |

Pay modes: `NONE` · `SESSION` · `DAY` · `FEE_SHARE`. Employment: `EMPLOYED` · `SELF_EMPLOYED` · `CONTRACTOR`. UI: `/app/team/pay` (separate from patient **Money**).

## Visits (AI note pipeline)

| POST | `/visits` | `{ appointmentId }` → start / resume visit |
| GET | `/visits/:id` | Visit detail (clinician) — includes notes + transcript |
| POST | `/visits/:id/consent` | `{ granted: true, method }` |
| POST | `/visits/:id/recording` | Start recording |
| POST | `/visits/:id/recording/upload` | multipart `audio` file |
| GET | `/visits/:id/rebook` | Suggest follow-up slots from Plan (clinician) |
| POST | `/visits/:id/rebook` | Book follow-up `{ startsAt }` (clinician) |
| POST | `/jobs/reminders` | Email + SMS reminders (staff; horizon from clinic settings) |
| POST | `/jobs/patient-emails` | Thank-you / review / no-show / same-day (staff; cron bearer for all clinics) |
| POST | `/jobs/retention` | Purge expired encrypted audio (owner) |

## Waitlist & ops

| Method | Path | Notes |
|--------|------|-------|
| GET | `/health` | Liveness (no auth); DB check |
| GET | `/waitlist?status=` | Queue (excludes cancelled by default) — **OWNER/RECEPTION** |
| POST | `/waitlist` | Add `{ patientId, appointmentTypeId, practitionerId? }` — **OWNER/RECEPTION** |
| POST | `/waitlist/:id` | `{ action: "accept" \| "decline" }` for offers |
| DELETE | `/waitlist/:id` | Remove from waitlist |
| GET | `/ops/tasks` | Unsigned notes, unpaid invoices, missing intake |
| GET | `/ops/pulse` | Clinic-TZ week utilisation, rebook %, unsigned, unpaid, new/return, week collected/deposits — **OWNER/RECEPTION** |
| GET | `/ops/support` | Support email + launch pointers (staff) |
| GET | `/finance/revenue?preset=day\|month\|year\|custom&…` | Owner revenue analysis (collected, deposits, outstanding, breakdowns) — **OWNER** |

Cancelling an appointment (`PATCH /appointments/:id` with `status: CANCELLED`) auto-offers the freed slot to the next matching waitlist entry (email + `OFFERED` status).

## Compliance (UK)

| Method | Path | Notes |
|--------|------|-------|
| GET | `/clinic/compliance` | Retention days, privacy notice version, data region |
| GET | `/clinic/compliance?audits=1&from=&to=&patientId=` | Note views + patient prep access export (JSON) |
| PATCH | `/clinic/compliance` | `{ audioRetentionDays }` — owner only |

Public privacy notice: `/privacy`. Booking intake links to it.

Roles (enforced on routes): **OWNER** / **PRACTITIONER** for clinical **read and write** (notes, visits, prep note bodies, rebook from plan); **OWNER** / **RECEPTION** for invoice pay; staff for patients directory & diary.

## Public booking

| GET | `/public/clinics/:slug` | Clinic booking catalog |
| GET | `/public/clinics/:slug/slots?appointmentTypeId=&practitionerId=` | Next available slots |
| POST | `/public/clinics/:slug` | Book online (optional `clientBookingKey` UUID — retries return the same appointment) |

**Website pages:** `/book/:slug` (full) · `/embed/:slug` (iframe for clinic sites). See `docs/WEBSITE_INTEGRATION.md`.

## Notes

| GET | `/notes?status=DRAFT&practitionerId=` | List metadata only (clinician; **no content**). Practitioners default to their own visit notes |
| GET | `/notes?templates=1` | Templates (clinician) |
| GET | `/notes/:id` | Full note + audit `viewed` (clinician) |
| GET | `/notes/:id/document?kind=clinical_note\|gp_letter` | Printable signed note / GP letter with clinic letterhead, practitioner registration, signed-by, full date/time, note ref (clinician) |
| PATCH | `/notes/:id` | Update draft `{ content }` (clinician) |
| POST | `/notes/:id/sign` | Sign & lock (clinician) |

## Invoices (mark paid only)

| GET | `/invoices?status=` | List — **OWNER/RECEPTION** |
| POST | `/invoices` | Create (GBP) — **OWNER/RECEPTION** |
| POST | `/invoices/:id/pay` | Mark paid `{ method }` — **OWNER/RECEPTION** |
| DELETE | `/invoices/:id/pay` | Mark unpaid — **OWNER/RECEPTION** |

## Setup

```bash
cd web
# ensure Postgres + DATABASE_URL
npx prisma db push
npm run db:seed
npm run dev
```

`AI_PROVIDER=mock` (default) or `openai` with `OPENAI_API_KEY` for Whisper + structured notes.

Audio at rest is AES-256-GCM encrypted; set `AUDIO_ENCRYPTION_KEY` (or rely on `AUTH_SECRET`). See `docs/UK_COMPLIANCE.md`.
