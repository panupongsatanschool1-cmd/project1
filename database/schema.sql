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
    phone      VARCHAR(15)
);

CREATE TABLE Book (
    book_id    INTEGER PRIMARY KEY AUTOINCREMENT,
    title      VARCHAR(150) NOT NULL,
    author     VARCHAR(100) NOT NULL,
    status     VARCHAR(10)  NOT NULL DEFAULT 'ว่าง'
               CHECK (status IN ('ว่าง','ถูกยืม'))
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
('somchai','1234','สมชาย ใจดี','0811111111'),
('somying','1234','สมหญิง รักเรียน','0822222222'),
('malee','1234','มาลี สุขสบาย','0833333333');

INSERT INTO Book (title, author, status) VALUES
('การเขียนโปรแกรมเบื้องต้น','อ.ปรีชา','ว่าง'),
('ฐานข้อมูลสำหรับมือใหม่','อ.วิภา','ว่าง'),
('พื้นฐานเครือข่ายคอมพิวเตอร์','อ.สมศักดิ์','ว่าง');
