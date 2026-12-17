const express = require('express');
const session = require('express-session');
const Database = require('better-sqlite3');
const path = require('path');

// 2.2.1 เชื่อมต่อฐานข้อมูล
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'database', 'library.db');
const db = new Database(DB_PATH);
db.pragma('foreign_keys = ON');

const app = express();
app.use(express.json());
app.use(session({ secret: 'library-secret', resave: false, saveUninitialized: false }));
app.use(express.static(path.join(__dirname, 'public')));

const need = (...v) => v.every(x => x && String(x).trim() !== '');
const memberOnly = (req, res, next) => req.session.member ? next() : res.status(401).json({ error: 'กรุณาเข้าสู่ระบบสมาชิก' });
const adminOnly = (req, res, next) => req.session.admin ? next() : res.status(401).json({ error: 'กรุณาเข้าสู่ระบบผู้ดูแลระบบ' });

// 2.2.3 สมัครสมาชิก
app.post('/api/register', (req, res) => {
  const { username, password, full_name, phone } = req.body;
  if (!need(username, password, full_name)) return res.status(400).json({ error: 'กรอกข้อมูลไม่ครบ' });
  try {
    db.prepare('INSERT INTO Member (username,password,full_name,phone) VALUES (?,?,?,?)')
      .run(username.trim(), password, full_name.trim(), phone || null);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: 'ชื่อผู้ใช้นี้ถูกใช้แล้ว' }); }
});

// 2.2.4 เข้าสู่ระบบสมาชิก
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  if (!need(username, password)) return res.status(400).json({ error: 'กรอกข้อมูลไม่ครบ' });
  const m = db.prepare('SELECT member_id, full_name FROM Member WHERE username=? AND password=?').get(username, password);
  if (!m) return res.status(401).json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
  req.session.member = m; res.json(m);
});

// 2.2.10 เข้าสู่ระบบแอดมิน
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body;
  if (!need(username, password)) return res.status(400).json({ error: 'กรอกข้อมูลไม่ครบ' });
  const a = db.prepare('SELECT admin_id, full_name FROM Admin WHERE username=? AND password=?').get(username, password);
  if (!a) return res.status(401).json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
  req.session.admin = a; res.json(a);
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
  const { title, author } = req.body;
  if (!need(title, author)) return res.status(400).json({ error: 'กรอกข้อมูลไม่ครบ' });
  db.prepare("INSERT INTO Book (title,author,status) VALUES (?,?, 'ว่าง')").run(title.trim(), author.trim());
  res.json({ ok: true });
});

// 2.2.13 หนังสือที่ถูกยืม (ใครยืม)
app.get('/api/admin/borrowed', adminOnly, (req, res) => res.json(db.prepare(
  `SELECT b.title, m.full_name, br.borrow_date FROM Borrow br
   JOIN Book b ON b.book_id=br.book_id JOIN Member m ON m.member_id=br.member_id
   WHERE br.return_date IS NULL ORDER BY br.borrow_date`).all()));

app.listen(3000, () => console.log('เปิดที่ http://localhost:3000'));
