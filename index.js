const express = require('express');
const bodyParser = require('body-parser');
const { db, run } = require('./db');
const { reconcileIdentity } = require('./contactService');

const app = express();
app.use(bodyParser.json());

// initialize database table
async function initDb() {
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
}

app.post('/identify', async (req, res) => {
  try {
    // CORRECT - PDF spec
    const { email, phoneNumber } = req.body || {};
    // require at least one identifier
    if (!email && !phoneNumber) {
      return res.status(400).json({ error: 'Email or phoneNumber required' });
    }
    // now pass through directly – service will handle conversion
    const result = await reconcileIdentity({ email, phoneNumber });
    res.json({ contact: result });
  } catch (err) {
    console.error('identify error', err);
    res.status(500).json({ error: err.message || 'internal' });
  }
});

const port = process.env.PORT || 3000;
initDb().then(() => {
  app.listen(port, () => {
    console.log(`Server listening on ${port}`);
  });
});
