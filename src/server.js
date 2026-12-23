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

const app = express();
app.use(session({ secret: 'library-secret', resave: false, saveUninitialized: false }));
app.use(express.static(path.join(__dirname, 'public')));

const need = (...v) => v.every(x => x && String(x).trim() !== '');
const isText = (...v) => v.every(x => typeof x === 'string');
const badType = res => res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง' });
const memberOnly = (req, res, next) => req.session.member ? next() : res.status(401).json({ error: 'กรุณาเข้าสู่ระบบสมาชิก' });
const adminOnly = (req, res, next) => req.session.admin ? next() : res.status(401).json({ error: 'กรุณาเข้าสู่ระบบผู้ดูแลระบบ' });

// รูปปก: เฉพาะเส้นทางเพิ่มหนังสือของแอดมินที่รับข้อมูลใหญ่ได้
app.post('/api/admin/books', adminOnly, express.json({ limit: '3mb' }));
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

// 2.2.3 สมัครสมาชิก
app.post('/api/register', (req, res) => {
  const { username, password, full_name, phone } = req.body;
  if (!need(username, password, full_name)) return res.status(400).json({ error: 'กรอกข้อมูลไม่ครบ' });
  if (!isText(username, password, full_name) || (phone && !isText(phone))) return badType(res);
  if (db.prepare('SELECT 1 FROM Admin WHERE username=?').get(username.trim()))
    return res.status(400).json({ error: 'ชื่อผู้ใช้นี้ถูกใช้แล้ว' });
  try {
    db.prepare('INSERT INTO Member (username,password,full_name,phone) VALUES (?,?,?,?)')
      .run(username.trim(), password, full_name.trim(), phone || null);
    res.json({ ok: true });
  } catch (e) {
    if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(400).json({ error: 'ชื่อผู้ใช้นี้ถูกใช้แล้ว' });
    console.error(e);
    res.status(500).json({ error: 'บันทึกข้อมูลไม่สำเร็จ' });
  }
});

// 2.2.4 + 2.2.10 เข้าสู่ระบบหน้าเดียว แยกสิทธิ์ตามบัญชี
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  if (!need(username, password)) return res.status(400).json({ error: 'กรอกข้อมูลไม่ครบ' });
  if (!isText(username, password)) return badType(res);
  const admin = db.prepare('SELECT admin_id, full_name FROM Admin WHERE username=? AND password=?').get(username.trim(), password);
  const member = admin ? null : db.prepare('SELECT member_id, full_name FROM Member WHERE username=? AND password=?').get(username.trim(), password);
  if (!admin && !member) return res.status(401).json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
  delete req.session.admin; delete req.session.member;
  if (admin) req.session.admin = admin; else req.session.member = member;
  res.json({ role: admin ? 'admin' : 'member' });
});

app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get('/api/me', (req, res) => res.json({ member: req.session.member || null, admin: req.session.admin || null }));

// 2.2.5-2.2.6 รายการหนังสือ + สถานะ
app.get('/api/books', (req, res) => res.json(db.prepare('SELECT * FROM Book ORDER BY book_id').all()));

// 2.2.7 ยืม
app.post('/api/borrow', memberOnly, (req, res) => {
  const { book_id } = req.body;
  if (!need(book_id)) return res.status(400).json({ error: 'กรุณาเลือกหนังสือ' });
  const tx = db.transaction(() => {
    const b = db.prepare('SELECT status FROM Book WHERE book_id=?').get(book_id);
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
  `SELECT br.borrow_id, b.title, br.borrow_date, br.return_date FROM Borrow br
   JOIN Book b ON b.book_id=br.book_id WHERE br.member_id=? ORDER BY br.borrow_id DESC`).all(req.session.member.member_id)));

// 2.2.11 สมาชิกทั้งหมด (ไม่ส่งรหัสผ่าน)
app.get('/api/admin/members', adminOnly, (req, res) =>
  res.json(db.prepare('SELECT member_id, username, full_name, phone FROM Member ORDER BY member_id').all()));

// 2.2.12 เพิ่มหนังสือ
app.post('/api/admin/books', adminOnly, (req, res) => {
  const { title, author, image } = req.body;
  if (!need(title, author)) return res.status(400).json({ error: 'กรอกข้อมูลไม่ครบ' });
  if (!isText(title, author)) return badType(res);
  let cover = null;
  if (image) {
    const img = readImage(image);
    if (!img) return res.status(400).json({ error: 'รูปต้องเป็น JPG, PNG หรือ WEBP ไม่เกิน 2 MB' });
    cover = `${crypto.randomUUID()}.${img.ext}`;
    fs.mkdirSync(COVER_DIR, { recursive: true });
    fs.writeFileSync(path.join(COVER_DIR, cover), img.buf);
  }
  db.prepare('INSERT INTO Book (title,author,cover) VALUES (?,?,?)').run(title.trim(), author.trim(), cover);
  res.json({ ok: true });
});

// Dashboard ผู้ดูแลระบบ
app.get('/api/admin/dashboard', adminOnly, (req, res) => {
  const count = sql => db.prepare(sql).get().n;
  const from = `FROM Borrow br JOIN Book b ON b.book_id=br.book_id JOIN Member m ON m.member_id=br.member_id`;
  res.json({
    total: count('SELECT COUNT(*) n FROM Book'),
    free: count("SELECT COUNT(*) n FROM Book WHERE status='ว่าง'"),
    borrowedCount: count("SELECT COUNT(*) n FROM Book WHERE status='ถูกยืม'"),
    members: count('SELECT COUNT(*) n FROM Member'),
    borrowed: db.prepare(`SELECT b.title, m.full_name, br.borrow_date ${from} WHERE br.return_date IS NULL ORDER BY br.borrow_id DESC`).all(),
    // 5 เหตุการณ์ล่าสุด (การคืนอยู่หลังการยืมในวันเดียวกัน)
    recent: db.prepare(`SELECT * FROM (
        SELECT 'ยืม' action, b.title, m.full_name, br.borrow_date date, 0 step, br.borrow_id id ${from}
        UNION ALL
        SELECT 'คืน', b.title, m.full_name, br.return_date, 1, br.borrow_id ${from} WHERE br.return_date IS NOT NULL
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
