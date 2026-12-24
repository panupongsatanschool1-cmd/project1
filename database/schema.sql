PRAGMA foreign_keys = ON;

CREATE TABLE Admin (
    admin_id   INTEGER PRIMARY KEY AUTOINCREMENT,
    username   VARCHAR(30)  NOT NULL UNIQUE,
    password   VARCHAR(50)  NOT NULL,
    full_name  VARCHAR(100) NOT NULL
);

CREATE TABLE Member (
    member_id  INTEGER PRIMARY KEY AUTOINCREMENT,
    username   VARCHAR(30)  NOT NULL UNIQUE,
    password   VARCHAR(50)  NOT NULL,
    full_name  VARCHAR(100) NOT NULL,
    phone      VARCHAR(15),
    deleted    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE Book (
    book_id    INTEGER PRIMARY KEY AUTOINCREMENT,
    title      VARCHAR(150) NOT NULL,
    author     VARCHAR(100) NOT NULL,
    status     VARCHAR(10)  NOT NULL DEFAULT 'ว่าง'
               CHECK (status IN ('ว่าง','ถูกยืม')),
<<<<<<< HEAD
    cover      VARCHAR(100),
    deleted    INTEGER NOT NULL DEFAULT 0
=======
    cover      VARCHAR(100)
>>>>>>> dc574c3aae7d3e5ed7f58d8754995a4436215e3b
);

CREATE TABLE Borrow (
    borrow_id    INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id    INTEGER NOT NULL,
    book_id      INTEGER NOT NULL,
    borrow_date  DATE NOT NULL,
    return_date  DATE,
    FOREIGN KEY (member_id) REFERENCES Member(member_id),
    FOREIGN KEY (book_id)   REFERENCES Book(book_id)
);

-- ข้อมูลตัวอย่าง
INSERT INTO Admin (username, password, full_name) VALUES ('admin','admin123','ผู้ดูแลระบบ');

INSERT INTO Member (username, password, full_name, phone) VALUES
('panupong','1234','panupong','0812223333'),
('pati','1234','ปฎิภาณ','0845554446'),
('Noppadol','1234','นพดล','0825557777');

-- หนังสือตัวอย่าง: รัน  node ../database/update_books.js  จากโฟลเดอร์ src
