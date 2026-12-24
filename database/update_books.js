// รันจากโฟลเดอร์ src:  node ../database/update_books.js
// สำรองฐานข้อมูล แล้วแทนหนังสือเป็น 10 เล่มใหม่ (ล้างประวัติยืม-คืน)
const path = require('path');
const Database = require(require.resolve('better-sqlite3', { paths: [path.join(__dirname, '..', 'src')] }));
const file = process.env.DB_PATH || path.join(__dirname, 'library.db');
const books = [
  ['อยากเป็นคนธรรมดาไม่ต้องอ่าน', 'CK Cheong'],
  ['Winner Mindset สูตรโกงชีวิต (ที่โรงเรียนไม่สอน)', 'ภูผา อมรกิจจา'],
  ['Start With Why ทำไมต้องเริ่มด้วย "ทำไม"', 'Simon Sinek'],
  ['จิตวิทยาสายดาร์ก', 'Dr. Hiro'],
  ['สโนว์ไวท์กับคนแคระทั้งเจ็ด', 'Ronne Randall'],
  ['พ่อรวยสอนลูก Rich Dad Poor Dad', 'Robert T. Kiyosaki'],
  ['เงียบให้ถูกจังหวะ...คนชนะไม่พูดมาก', 'Mark Goulston'],
  ['มั่งคั่งทั้งชีวิต Money Mastery', 'ภัทรพล ศิลปาจารย์'],
  ['เพราะเป็นวัยรุ่นจึงเจ็บปวด', 'คิมรันโด'],
  ['หญ้าแฝก The Vetiver Grass Project', 'ฝ่ายวิชาการ สถาพรบุ๊คส์']
];
const db = new Database(file);
db.backup(file + '.bak-' + Date.now()).then(() => {
  db.transaction(() => {
    if (!db.pragma('table_info(Book)').some(c => c.name === 'cover')) db.exec('ALTER TABLE Book ADD COLUMN cover VARCHAR(100)');
    db.exec("DELETE FROM Borrow; DELETE FROM Book; DELETE FROM sqlite_sequence WHERE name IN ('Borrow','Book')");
    const add = db.prepare('INSERT INTO Book (title,author,cover) VALUES (?,?,?)');
    books.forEach(([t, a], i) => add.run(t, a, `${i + 1}.png`));
  })();
  db.close();
  console.log('อัปเดตหนังสือ 10 เล่มแล้ว (สำรองไฟล์เดิมไว้ในโฟลเดอร์ database)');
});
