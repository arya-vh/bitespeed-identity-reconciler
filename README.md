# Bitespeed Identity Reconciliation Service

A simple Node.js/Express application implementing the `/identify` endpoint as described in the Bitespeed PDF. Uses SQLite to store contact records and performs identity reconciliation logic when new data arrives.

## Features

- Store contacts with `email`, `phoneNumber`, `linkedId`, `precedence`, and `updatedAt`.
- Match incoming identifiers (emails/phone numbers) to existing contacts.
- Create new primary when no match is found.
- Link new information as secondaries when identifiers overlap.
- Merge multiple primary records if a request ties them together.
- Transactional behavior to avoid partial updates.
- Consolidated response structure with primary id, unique emails/phones, and secondary ids.

## API

### POST `/identify`

**Body schema**:

```json
{
  "email": "string",
  "phoneNumber": "string"
}
```

**Response**:

```json
{
  "contact": {
    "primaryContactId": 1,
    "emails": ["foo@example.com"],
    "phoneNumbers": ["123"],
    "secondaryContactIds": [2,3]
  }
}
```

## Getting started

```bash
npm install
npm run start   # or npm run dev for nodemon
```

Run tests with `npm test` (Jest + Supertest). The suite includes examples that mirror the PDF use cases.

Requests should supply a single `email` or `phoneNumber` value (or both); the service will create or merge contacts accordingly.

Contact data is persisted to `contacts.sqlite` in the project root.

---

This repository was set up by an AI assistant (GitHub Copilot) with full implementation of the identity reconciliation logic.
