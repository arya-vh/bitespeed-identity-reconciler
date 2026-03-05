const { run, get, all } = require('./db');

// helper to find the root primary of a contact row
async function findRoot(contact, cache = {}) {
  if (!contact || !contact.linkedId) return contact;
  if (cache[contact.id]) return cache[contact.id];
  const next = await get('SELECT * FROM Contact WHERE id = ?', [contact.linkedId]);
  const root = await findRoot(next, cache);
  cache[contact.id] = root;
  return root;
}

// gather all contacts currently in DB (this might be a small table)
async function loadAllContacts() {
  return all('SELECT * FROM Contact');
}

// compute roots for every contact, returns map id->rootId
async function computeRootMap(contacts) {
  const map = {};
  const cache = {};
  for (const c of contacts) {
    const root = await findRoot(c, cache);
    map[c.id] = root ? root.id : c.id;
  }
  return map;
}

// build consolidated arrays
function consolidateChain(chainRows, primaryId) {
  const emails = [];
  const phones = [];
  // ensure primary contact first
  const primaryRow = chainRows.find((r) => r.id === primaryId);
  if (primaryRow) {
    if (primaryRow.email && !emails.includes(primaryRow.email)) emails.push(primaryRow.email);
    if (primaryRow.phoneNumber && !phones.includes(primaryRow.phoneNumber)) phones.push(primaryRow.phoneNumber);
  }
  for (const r of chainRows) {
    if (r.id === primaryId) continue;
    if (r.email && !emails.includes(r.email)) emails.push(r.email);
    if (r.phoneNumber && !phones.includes(r.phoneNumber)) phones.push(r.phoneNumber);
  }
  return { emails, phones };
}

async function reconcileIdentity({ emails = [], phoneNumbers = [], email, phoneNumber } = {}) {
  // accept single values per PDF spec; convert to arrays
  if (email) {
    emails = emails || [];
    if (!emails.includes(email)) emails.unshift(email);
  }
  if (phoneNumber) {
    phoneNumbers = phoneNumbers || [];
    if (!phoneNumbers.includes(phoneNumber)) phoneNumbers.unshift(phoneNumber);
  }
  // ensure arrays
  emails = emails || [];
  phoneNumbers = phoneNumbers || [];

  // begin transaction
  await run('BEGIN TRANSACTION');
  try {
    // step 1: find all matching contacts by email or phone
    const clauses = [];
    const params = [];
    if (emails && emails.length) {
      for (const e of emails) {
        clauses.push('email = ?');
        params.push(e);
      }
    }
    if (phoneNumbers && phoneNumbers.length) {
      for (const p of phoneNumbers) {
        clauses.push('phoneNumber = ?');
        params.push(p);
      }
    }

    let matches = [];
    if (clauses.length) {
      const sql = `SELECT * FROM Contact WHERE ${clauses.join(' OR ')}`;
      matches = await all(sql, params);
    }

    if (matches.length === 0) {
      // no match: create new primary using first email/phone
      const email = emails.length ? emails[0] : null;
      const phone = phoneNumbers.length ? phoneNumbers[0] : null;
      const now = new Date().toISOString();
      const r = await run(
        'INSERT INTO Contact(email, phoneNumber, linkedId, precedence, updatedAt) VALUES (?,?,?,?,?)',
        [email, phone, null, 'primary', now]
      );
      const primaryId = r.lastID;
      await run('COMMIT');
      return {
        primaryContactId: primaryId,
        emails: email ? [email] : [],
        phoneNumbers: phone ? [phone] : [],
        secondaryContactIds: [],
      };
    }

    // there are some matched rows; we need to determine root primaries
    const allContacts = await loadAllContacts();
    const rootMap = await computeRootMap(allContacts);

    // unique root ids from matches
    const rootIdsSet = new Set();
    for (const m of matches) {
      const rootId = rootMap[m.id] || m.id;
      rootIdsSet.add(rootId);
    }
    const rootIds = Array.from(rootIdsSet);

    // choose oldest primary (smallest id)
    const primaryId = Math.min(...rootIds);

    // if multiple roots, we need to merge chains into the chosen primary
    if (rootIds.length > 1) {
      // update every contact whose root is not primaryId
      for (const c of allContacts) {
        const rId = rootMap[c.id];
        if (rId && rId !== primaryId) {
          // this node belongs to a chain we should merge
          // update linkedId to primaryId and precedence to secondary
          await run(
            'UPDATE Contact SET linkedId = ?, precedence = ?, updatedAt = ? WHERE id = ?',
            [primaryId, 'secondary', new Date().toISOString(), c.id]
          );
          // also update our in-memory rootMap so future logic sees primaryId
          rootMap[c.id] = primaryId;
        }
      }
    }

    // after potential merges our primary chain is all contacts whose rootMap value === primaryId
    const chainRows = allContacts.filter((c) => rootMap[c.id] === primaryId);

    // next: insert any new combos from request that are not already in the chain
    // compute set of existing combos
    const existingCombo = new Set(chainRows.map((c) => `${c.email || ''}||${c.phoneNumber || ''}`));
    for (const e of (emails.length ? emails : [null])) {
      for (const p of (phoneNumbers.length ? phoneNumbers : [null])) {
        const key = `${e || ''}||${p || ''}`;
        if (!existingCombo.has(key)) {
          // insert secondary
          const now = new Date().toISOString();
          await run(
            'INSERT INTO Contact(email, phoneNumber, linkedId, precedence, updatedAt) VALUES (?,?,?,?,?)',
            [e, p, primaryId, 'secondary', now]
          );
        }
      }
    }

    // fetch updated chain
    const updatedAll = await loadAllContacts();
    const updatedRoots = await computeRootMap(updatedAll);
    const updatedChain = updatedAll.filter((c) => updatedRoots[c.id] === primaryId);

    // consolidate emails/phones
    const { emails: outEmails, phones: outPhones } = consolidateChain(updatedChain, primaryId);
    const secondaryIds = updatedChain.filter((c) => c.id !== primaryId).map((c) => c.id);

    await run('COMMIT');

    return {
      primaryContactId: primaryId,
      emails: outEmails,
      phoneNumbers: outPhones,
      secondaryContactIds: secondaryIds,
    };
  } catch (err) {
    await run('ROLLBACK');
    throw err;
  }
}

module.exports = {
  reconcileIdentity,
};