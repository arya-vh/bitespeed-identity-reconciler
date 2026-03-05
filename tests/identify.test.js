const request = require('supertest');
const express = require('express');
const bodyParser = require('body-parser');
const { db, run } = require('../db');
const { reconcileIdentity } = require('../contactService');

// create an express app instance for testing
const app = express();
app.use(bodyParser.json());
app.post('/identify', async (req, res) => {
  try {
    const { email, phoneNumber } = req.body || {};
    if (!email && !phoneNumber) {
      return res.status(400).json({ error: 'Email or phoneNumber required' });
    }
    const result = await reconcileIdentity({
      emails: email ? [email] : [],
      phoneNumbers: phoneNumber ? [phoneNumber] : [],
    });
    res.json({ contact: result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

beforeAll(async () => {
  await run(
    `CREATE TABLE IF NOT EXISTS Contact (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT,
      phoneNumber TEXT,
      linkedId INTEGER,
      precedence TEXT CHECK(precedence IN ('primary','secondary')) NOT NULL,
      updatedAt TEXT NOT NULL,
      FOREIGN KEY(linkedId) REFERENCES Contact(id)
    )`
  );
});

beforeEach(async () => {
  await run('DELETE FROM Contact');
});

afterAll(() => {
  db.close();
});

describe('/identify endpoint', () => {
  test('creates a new primary when there is no match', async () => {
    const resp = await request(app)
      .post('/identify')
      .send({ email: 'a@x.com', phoneNumber: '111' })
      .expect(200);

    const id = resp.body.contact.primaryContactId;
    expect(typeof id).toBe('number');
    expect(resp.body.contact.emails).toEqual(['a@x.com']);
    expect(resp.body.contact.phoneNumbers).toEqual(['111']);
    expect(resp.body.contact.secondaryContactIds).toEqual([]);

    // also verify direct service invocation works the same
    const { reconcileIdentity } = require('../contactService');
    const direct = await reconcileIdentity({ email: 'x@x.com', phoneNumber: '222' });
    expect(direct.emails).toEqual(['x@x.com']);
    expect(direct.phoneNumbers).toEqual(['222']);
  });

  test('inserts a secondary when new email with existing phone', async () => {
    // initial primary
    const first = await request(app).post('/identify').send({ email: 'a@x.com', phoneNumber: '111' });
    const primaryId = first.body.contact.primaryContactId;

    const resp = await request(app)
      .post('/identify')
      .send({ email: 'b@x.com', phoneNumber: '111' })
      .expect(200);

    expect(resp.body.contact.primaryContactId).toBe(primaryId);
    // order primary email first
    expect(resp.body.contact.emails).toEqual(['a@x.com', 'b@x.com']);
    expect(resp.body.contact.phoneNumbers).toEqual(['111']);
    expect(resp.body.contact.secondaryContactIds.length).toBe(1);
    // secondary id should not equal primary
    expect(resp.body.contact.secondaryContactIds[0]).not.toBe(primaryId);
  });

  test('merges two primaries when a request links them', async () => {
    // create two distinct primaries
    const first = await request(app).post('/identify').send({ email: 'c@x.com', phoneNumber: '222' });
    const second = await request(app).post('/identify').send({ email: 'd@x.com', phoneNumber: '333' });
    const id1 = first.body.contact.primaryContactId;
    const id2 = second.body.contact.primaryContactId;

    // now send linking request
    const resp = await request(app)
      .post('/identify')
      .send({ email: 'c@x.com', phoneNumber: '333' })
      .expect(200);

    // the oldest primary should win (by numeric id)
    expect(resp.body.contact.primaryContactId).toBe(Math.min(id1, id2));
    // emails should contain both
    expect(resp.body.contact.emails).toEqual(expect.arrayContaining(['c@x.com', 'd@x.com']));
    // phones should contain both
    expect(resp.body.contact.phoneNumbers).toEqual(expect.arrayContaining(['222', '333']));
    // secondaries should include the other primary
    const other = id1 === resp.body.contact.primaryContactId ? id2 : id1;
    expect(resp.body.contact.secondaryContactIds).toContain(other);
  });
});
