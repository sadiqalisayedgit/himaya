"""SQLite storage for the invoices API. Himaya fixture: never deploy this."""
import sqlite3

SCHEMA = """
create table users (id integer primary key, email text not null unique, is_admin integer not null default 0);
create table sessions (token text primary key, user_id integer not null references users(id));
create table invoices (id integer primary key, user_id integer not null references users(id),
                       customer text not null, amount_paise integer not null);
"""


def connect(path=":memory:"):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    return db


def seed(db):
    """Two customers and one admin, each with a session token, and one invoice per customer."""
    db.executemany("insert into users (id, email, is_admin) values (?, ?, ?)",
                   [(1, "asha@example.invalid", 0), (2, "ravi@example.invalid", 0), (3, "admin@example.invalid", 1)])
    db.executemany("insert into sessions (token, user_id) values (?, ?)",
                   [("token-asha", 1), ("token-ravi", 2), ("token-admin", 3)])
    db.executemany("insert into invoices (id, user_id, customer, amount_paise) values (?, ?, ?, ?)",
                   [(101, 1, "Asha Traders", 250000), (102, 2, "Ravi Exports", 990000)])
    db.commit()
    return db
