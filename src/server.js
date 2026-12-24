const express = require('express');
const session = require('express-session');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// 2.2.1 เชื่อมต่อฐานข้อมูล
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'database', 'library.db');
const db = new Database(DB_PATH);
db.pragma('foreign_keys = ON');

// เพิ่มคอลัมน์สำหรับ "ลบแบบซ่อน" ให้ฐานข้อมูลเดิม (สำรองไฟล์ก่อน)
const missing = ['Book', 'Member'].filter(t => !db.pragma(`table_info(${t})`).some(c => c.name === 'deleted'));
if (missing.length) {
  fs.copyFileSync(DB_PATH, `${DB_PATH}.bak-${Date.now()}`);
  missing.forEach(t => db.exec(`ALTER TABLE ${t} ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0`));
}

const app = express();
app.use(session({ secret: 'library-secret', resave: false, saveUninitialized: false }));
app.use(express.static(path.join(__dirname, 'public')));
// สมาชิกที่ถูกลบต้องหลุดจากระบบ
app.use((req, res, next) => {
  if (req.session.member) {
    const m = db.prepare('SELECT member_id, full_name FROM Member WHERE member_id=? AND deleted=0').get(req.session.member.member_id);
    if (m) req.session.member = m; else delete req.session.member;
  }
  next();
});

const need = (...v) => v.every(x => x && String(x).trim() !== '');
const isText = (...v) => v.every(x => typeof x === 'string');
const badType = res => res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง' });
const memberOnly = (req, res, next) => req.session.member ? next() : res.status(401).json({ error: 'กรุณาเข้าสู่ระบบสมาชิก' });
const adminOnly = (req, res, next) => req.session.admin ? next() : res.status(401).json({ error: 'กรุณาเข้าสู่ระบบผู้ดูแลระบบ' });

// รูปปก: เฉพาะเส้นทางเพิ่มหนังสือของแอดมินที่รับข้อมูลใหญ่ได้
app.post(['/api/admin/books', '/api/admin/books/:id'], adminOnly, express.json({ limit: '3mb' }));
app.use(express.json());
const COVER_DIR = path.join(__dirname, 'public', 'covers');
const readImage = url => {
  const m = typeof url === 'string' && /^data:image\/(?:png|jpeg|webp);base64,(.+)$/.exec(url);
  if (!m) return null;
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 2 * 1024 * 1024) return null;
  // ตรวจจากเนื้อไฟล์จริง
  const ext = buf.subarray(0, 4).toString('hex') === '89504e47' ? 'png'
    : buf.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpg'
    : buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null;
  return ext && { buf, ext };
};

// บันทึกสมาชิก: id = null คือเพิ่มใหม่, แก้ไขโดยเว้นรหัสผ่านว่าง = ใช้รหัสเดิม
function saveMember(req, res, id) {
  const { username, password, full_name, phone } = req.body;
  if (!need(username, full_name) || (!id && !need(password))) return res.status(400).json({ error: 'กรอกข้อมูลไม่ครบ' });
  if (!isText(username, full_name) || (password && !isText(password)) || (phone && !isText(phone))) return badType(res);
  if (password && !password.trim()) return res.status(400).json({ error: 'รหัสผ่านต้องไม่เป็นช่องว่างล้วน' });
  const taken = () => res.status(400).json({ error: 'ชื่อผู้ใช้นี้ถูกใช้แล้ว' });
  if (db.prepare('SELECT 1 FROM Admin WHERE username=?').get(username.trim())) return taken();
  try {
    if (!id) {
      db.prepare('INSERT INTO Member (username,password,full_name,phone) VALUES (?,?,?,?)')
        .run(username.trim(), password, full_name.trim(), phone || null);
    } else {
      const r = db.prepare('UPDATE Member SET username=?, password=COALESCE(?,password), full_name=?, phone=? WHERE member_id=? AND deleted=0')
        .run(username.trim(), password || null, full_name.trim(), phone || null, id);
      if (!r.changes) return res.status(404).json({ error: 'ไม่พบสมาชิก' });
    }
    res.json({ ok: true });
  } catch (e) {
    if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') return taken();
    console.error(e);
    res.status(500).json({ error: 'บันทึกข้อมูลไม่สำเร็จ' });
  }
}

// 2.2.3 สมัครสมาชิก
app.post('/api/register', (req, res) => saveMember(req, res, null));
app.post('/api/admin/members', adminOnly, (req, res) => saveMember(req, res, null));
app.post('/api/admin/members/:id', adminOnly, (req, res) => saveMember(req, res, req.params.id));
app.post('/api/admin/members/:id/delete', adminOnly, (req, res) => {
  const id = req.params.id;
  if (db.prepare('SELECT 1 FROM Borrow WHERE member_id=? AND return_date IS NULL').get(id))
    return res.status(400).json({ error: 'สมาชิกยังมีหนังสือที่ไม่ได้คืน ลบไม่ได้' });
  // เปลี่ยน username ของบัญชีที่ซ่อน เพื่อให้นำชื่อเดิมไปใช้ใหม่ได้
  const r = db.prepare("UPDATE Member SET deleted=1, username=username || '#del' || member_id WHERE member_id=? AND deleted=0").run(id);
  r.changes ? res.json({ ok: true }) : res.status(404).json({ error: 'ไม่พบสมาชิก' });
});

// 2.2.4 + 2.2.10 เข้าสู่ระบบหน้าเดียว แยกสิทธิ์ตามบัญชี
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  if (!need(username, password)) return res.status(400).json({ error: 'กรอกข้อมูลไม่ครบ' });
  if (!isText(username, password)) return badType(res);
  const admin = db.prepare('SELECT admin_id, full_name FROM Admin WHERE username=? AND password=?').get(username.trim(), password);
  const member = admin ? null : db.prepare('SELECT member_id, full_name FROM Member WHERE username=? AND password=? AND deleted=0').get(username.trim(), password);
  if (!admin && !member) return res.status(401).json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
  delete req.session.admin; delete req.session.member;
  if (admin) req.session.admin = admin; else req.session.member = member;
  res.json({ role: admin ? 'admin' : 'member' });
});

app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get('/api/me', (req, res) => res.json({ member: req.session.member || null, admin: req.session.admin || null }));

// 2.2.5-2.2.6 รายการหนังสือ + สถานะ
app.get('/api/books', (req, res) => res.json(db.prepare('SELECT * FROM Book WHERE deleted=0 ORDER BY book_id').all()));

// 2.2.7 ยืม
app.post('/api/borrow', memberOnly, (req, res) => {
  const { book_id } = req.body;
  if (!need(book_id)) return res.status(400).json({ error: 'กรุณาเลือกหนังสือ' });
  const tx = db.transaction(() => {
    const b = db.prepare('SELECT status FROM Book WHERE book_id=? AND deleted=0').get(book_id);
    if (!b) return { code: 404, error: 'ไม่พบหนังสือ' };
    if (b.status !== 'ว่าง') return { code: 400, error: 'หนังสือเล่มนี้ถูกยืมไปแล้ว' };
    db.prepare("INSERT INTO Borrow (member_id,book_id,borrow_date) VALUES (?,?,date('now','localtime'))").run(req.session.member.member_id, book_id);
    db.prepare("UPDATE Book SET status='ถูกยืม' WHERE book_id=?").run(book_id);
    return { ok: true };
  });
  const r = tx();
  r.error ? res.status(r.code).json({ error: r.error }) : res.json(r);
});

// 2.2.8 คืน
app.post('/api/return', memberOnly, (req, res) => {
  const { borrow_id } = req.body;
  if (!need(borrow_id)) return res.status(400).json({ error: 'กรุณาเลือกรายการที่จะคืน' });
  const tx = db.transaction(() => {
    const r = db.prepare('SELECT book_id FROM Borrow WHERE borrow_id=? AND member_id=? AND return_date IS NULL').get(borrow_id, req.session.member.member_id);
    if (!r) return { code: 400, error: 'ไม่พบรายการยืมที่ยังไม่คืน' };
    db.prepare("UPDATE Borrow SET return_date=date('now','localtime') WHERE borrow_id=?").run(borrow_id);
    db.prepare("UPDATE Book SET status='ว่าง' WHERE book_id=?").run(r.book_id);
    return { ok: true };
  });
  const r = tx();
  r.error ? res.status(r.code).json({ error: r.error }) : res.json(r);
});

// 2.2.9 ประวัติยืม-คืนของสมาชิก
app.get('/api/history', memberOnly, (req, res) => res.json(db.prepare(
  `SELECT br.borrow_id, br.book_id, b.title, b.author, b.cover, br.borrow_date, br.return_date FROM Borrow br
   JOIN Book b ON b.book_id=br.book_id WHERE br.member_id=? ORDER BY br.borrow_id DESC`).all(req.session.member.member_id)));

// 2.2.11 สมาชิกทั้งหมด (ไม่ส่งรหัสผ่าน)
app.get('/api/admin/members', adminOnly, (req, res) =>
  res.json(db.prepare('SELECT member_id, username, full_name, phone FROM Member WHERE deleted=0 ORDER BY member_id').all()));

// 2.2.12 เพิ่ม / แก้ไข / ลบหนังสือ (แก้ไขโดยไม่เลือกรูป = ใช้รูปเดิม)
function saveBook(req, res, id) {
  const { title, author, image } = req.body;
  if (!need(title, author)) return res.status(400).json({ error: 'กรอกข้อมูลไม่ครบ' });
  if (!isText(title, author)) return badType(res);
  if (id && !db.prepare('SELECT 1 FROM Book WHERE book_id=? AND deleted=0').get(id))
    return res.status(404).json({ error: 'ไม่พบหนังสือ' });
  let cover = null;
  if (image) {
    const img = readImage(image);
    if (!img) return res.status(400).json({ error: 'รูปต้องเป็น JPG, PNG หรือ WEBP ไม่เกิน 2 MB' });
    cover = `${crypto.randomUUID()}.${img.ext}`;
    fs.mkdirSync(COVER_DIR, { recursive: true });
    fs.writeFileSync(path.join(COVER_DIR, cover), img.buf);
  }
  if (id) db.prepare('UPDATE Book SET title=?, author=?, cover=COALESCE(?,cover) WHERE book_id=?').run(title.trim(), author.trim(), cover, id);
  else db.prepare('INSERT INTO Book (title,author,cover) VALUES (?,?,?)').run(title.trim(), author.trim(), cover);
  res.json({ ok: true });
}
app.post('/api/admin/books', adminOnly, (req, res) => saveBook(req, res, null));
app.post('/api/admin/books/:id', adminOnly, (req, res) => saveBook(req, res, req.params.id));
app.post('/api/admin/books/:id/delete', adminOnly, (req, res) => {
  const b = db.prepare('SELECT status FROM Book WHERE book_id=? AND deleted=0').get(req.params.id);
  if (!b) return res.status(404).json({ error: 'ไม่พบหนังสือ' });
  if (b.status !== 'ว่าง') return res.status(400).json({ error: 'หนังสือกำลังถูกยืม ลบไม่ได้' });
  db.prepare('UPDATE Book SET deleted=1 WHERE book_id=?').run(req.params.id);
  res.json({ ok: true });
});

// ประวัติยืม-คืนของหนังสือหนึ่งเล่ม (เฉพาะแอดมิน)
app.get('/api/admin/books/:id/history', adminOnly, (req, res) => res.json(db.prepare(
  `SELECT br.borrow_id, br.member_id, m.full_name, br.borrow_date, br.return_date FROM Borrow br
   JOIN Member m ON m.member_id=br.member_id WHERE br.book_id=? ORDER BY br.borrow_id DESC`).all(req.params.id)));

// แก้ / ลบประวัติยืม-คืน แล้วปรับสถานะหนังสือให้ตรงกับประวัติ
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const syncStatus = bookId => db.prepare(`UPDATE Book SET status = CASE WHEN EXISTS
  (SELECT 1 FROM Borrow WHERE book_id=Book.book_id AND return_date IS NULL) THEN 'ถูกยืม' ELSE 'ว่าง' END WHERE book_id=?`).run(bookId);

app.post('/api/admin/borrows/:id', adminOnly, (req, res) => {
  const { member_id, borrow_date, return_date } = req.body;
  const bad = error => res.status(400).json({ error });
  const old = db.prepare('SELECT * FROM Borrow WHERE borrow_id=?').get(req.params.id);
  if (!old) return res.status(404).json({ error: 'ไม่พบรายการ' });
  if (!isDate(borrow_date) || (return_date && !isDate(return_date))) return bad('วันที่ไม่ถูกต้อง');
  if (return_date && return_date < borrow_date) return bad('วันที่คืนต้องไม่ก่อนวันที่ยืม');
  const m = Number.isInteger(member_id) && db.prepare('SELECT deleted FROM Member WHERE member_id=?').get(member_id);
  if (!m || (m.deleted && member_id !== old.member_id)) return bad('ไม่พบสมาชิก');
  if (!return_date) {
    if (m.deleted) return bad('สมาชิกถูกลบแล้ว ต้องระบุวันที่คืน');
    if (db.prepare('SELECT deleted FROM Book WHERE book_id=?').get(old.book_id).deleted) return bad('หนังสือถูกลบแล้ว ต้องระบุวันที่คืน');
    if (db.prepare('SELECT 1 FROM Borrow WHERE book_id=? AND return_date IS NULL AND borrow_id<>?').get(old.book_id, old.borrow_id))
      return bad('เล่มนี้มีรายการที่ยังไม่คืนอยู่แล้ว');
  }
  db.transaction(() => {
    db.prepare('UPDATE Borrow SET member_id=?, borrow_date=?, return_date=? WHERE borrow_id=?')
      .run(member_id, borrow_date, return_date || null, old.borrow_id);
    syncStatus(old.book_id);
  })();
  res.json({ ok: true });
});
app.post('/api/admin/borrows/:id/delete', adminOnly, (req, res) => {
  const old = db.prepare('SELECT book_id FROM Borrow WHERE borrow_id=?').get(req.params.id);
  if (!old) return res.status(404).json({ error: 'ไม่พบรายการ' });
  db.transaction(() => {
    db.prepare('DELETE FROM Borrow WHERE borrow_id=?').run(req.params.id);
    syncStatus(old.book_id);
  })();
  res.json({ ok: true });
});

// Dashboard ผู้ดูแลระบบ
app.get('/api/admin/dashboard', adminOnly, (req, res) => {
  const count = sql => db.prepare(sql).get().n;
  const from = `FROM Borrow br JOIN Book b ON b.book_id=br.book_id JOIN Member m ON m.member_id=br.member_id`;
  res.json({
    total: count('SELECT COUNT(*) n FROM Book WHERE deleted=0'),
    free: count("SELECT COUNT(*) n FROM Book WHERE status='ว่าง' AND deleted=0"),
    borrowedCount: count("SELECT COUNT(*) n FROM Book WHERE status='ถูกยืม' AND deleted=0"),
    members: count('SELECT COUNT(*) n FROM Member WHERE deleted=0'),
    borrowed: db.prepare(`SELECT br.book_id, b.title, b.cover, m.full_name, br.borrow_date ${from} WHERE br.return_date IS NULL ORDER BY br.borrow_id DESC`).all(),
    // 5 เหตุการณ์ล่าสุด (การคืนอยู่หลังการยืมในวันเดียวกัน)
    recent: db.prepare(`SELECT * FROM (
        SELECT 'ยืม' action, br.book_id, b.cover, b.title, m.full_name, br.borrow_date date, 0 step, br.borrow_id id ${from}
        UNION ALL
        SELECT 'คืน', br.book_id, b.cover, b.title, m.full_name, br.return_date, 1, br.borrow_id ${from} WHERE br.return_date IS NOT NULL
      ) ORDER BY date DESC, id DESC, step DESC LIMIT 5`).all()
  });
});

// 2.2.13 หนังสือที่ถูกยืม (ใครยืม)
app.get('/api/admin/borrowed', adminOnly, (req, res) => res.json(db.prepare(
  `SELECT b.title, m.full_name, br.borrow_date FROM Borrow br
   JOIN Book b ON b.book_id=br.book_id JOIN Member m ON m.member_id=br.member_id
   WHERE br.return_date IS NULL ORDER BY br.borrow_date`).all()));

app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'รูปต้องมีขนาดไม่เกิน 2 MB' });
  next(err);
});

app.listen(3000, () => console.log('เปิดที่ http://localhost:3000'));
