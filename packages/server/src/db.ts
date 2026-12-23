import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  AssignmentRecord,
  SubmissionFile,
  SubmissionRecord,
  UserRecord,
  UserRole,
} from '../../core/src/types';

export interface StoredUser extends UserRecord {
  readonly passwordHash: string;
}

export class SubmittrStore {
  readonly db: Database;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath, { create: true });
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'teacher', 'student')),
        classes_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS refresh_tokens (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS assignments (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        classes_json TEXT NOT NULL,
        max_marks INTEGER NOT NULL,
        deadline TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS submissions (
        id TEXT PRIMARY KEY,
        assignment_id TEXT NOT NULL,
        student_id TEXT NOT NULL,
        files_json TEXT NOT NULL,
        grade INTEGER,
        feedback TEXT,
        submitted_at TEXT NOT NULL,
        UNIQUE(assignment_id, student_id),
        FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE,
        FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);
      CREATE INDEX IF NOT EXISTS idx_submissions_assignment ON submissions(assignment_id);
    `);
  }

  countUsers(): number {
    const row = this.db.query('SELECT COUNT(*) AS count FROM users').get() as { count: number };
    return row.count;
  }

  createUser(
    username: string,
    passwordHash: string,
    role: UserRole,
    classes: readonly string[],
  ): UserRecord {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .query(
        'INSERT INTO users (id, username, password_hash, role, classes_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, username, passwordHash, role, JSON.stringify(classes), createdAt);
    return { id, username, role, classes, createdAt };
  }

  /**
   * Atomically create the first admin account. Returns null when a user already
   * exists so concurrent `/auth/bootstrap` requests cannot both succeed.
   */
  bootstrapAdmin(username: string, passwordHash: string): UserRecord | null {
    const run = this.db.transaction((name: string, hash: string): UserRecord | null => {
      const row = this.db.query('SELECT COUNT(*) AS count FROM users').get() as { count: number };
      if (row.count > 0) return null;
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      const classes: readonly string[] = [];
      this.db
        .query(
          'INSERT INTO users (id, username, password_hash, role, classes_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(id, name, hash, 'admin', JSON.stringify(classes), createdAt);
      return { id, username: name, role: 'admin', classes, createdAt };
    });
    return run(username, passwordHash);
  }

  findUserByUsername(username: string): StoredUser | null {
    const row = this.db
      .query('SELECT id, username, password_hash, role, classes_json, created_at FROM users WHERE username = ?')
      .get(username) as {
      id: string;
      username: string;
      password_hash: string;
      role: UserRole;
      classes_json: string;
      created_at: string;
    } | null;
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      passwordHash: row.password_hash,
      role: row.role,
      classes: JSON.parse(row.classes_json) as string[],
      createdAt: row.created_at,
    };
  }

  findUserById(id: string): UserRecord | null {
    const row = this.db
      .query('SELECT id, username, role, classes_json, created_at FROM users WHERE id = ?')
      .get(id) as {
      id: string;
      username: string;
      role: UserRole;
      classes_json: string;
      created_at: string;
    } | null;
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      role: row.role,
      classes: JSON.parse(row.classes_json) as string[],
      createdAt: row.created_at,
    };
  }

  listUsersByRole(role: UserRole): readonly UserRecord[] {
    const rows = this.db
      .query('SELECT id, username, role, classes_json, created_at FROM users WHERE role = ? ORDER BY username')
      .all(role) as {
      id: string;
      username: string;
      role: UserRole;
      classes_json: string;
      created_at: string;
    }[];
    return rows.map((row) => ({
      id: row.id,
      username: row.username,
      role: row.role,
      classes: JSON.parse(row.classes_json) as string[],
      createdAt: row.created_at,
    }));
  }

  updateUserClasses(userId: string, classes: readonly string[]): boolean {
    const res = this.db
      .query('UPDATE users SET classes_json = ? WHERE id = ?')
      .run(JSON.stringify(classes), userId);
    return res.changes > 0;
  }

  saveRefreshToken(token: string, userId: string, expiresAt: number): void {
    const now = Math.floor(Date.now() / 1000);
    this.db.query('DELETE FROM refresh_tokens WHERE expires_at <= ?').run(now);
    this.db
      .query('INSERT OR REPLACE INTO refresh_tokens (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(token, userId, expiresAt);
  }

  getRefreshToken(token: string): { userId: string; expiresAt: number } | null {
    const row = this.db
      .query('SELECT user_id, expires_at FROM refresh_tokens WHERE token = ?')
      .get(token) as { user_id: string; expires_at: number } | null;
    if (!row) return null;
    return { userId: row.user_id, expiresAt: row.expires_at };
  }

  revokeRefreshToken(token: string): void {
    this.db.query('DELETE FROM refresh_tokens WHERE token = ?').run(token);
  }

  createAssignment(input: {
    title: string;
    description: string;
    ownerId: string;
    classes: readonly string[];
    maxMarks: number;
    deadline: string;
  }): AssignmentRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .query(
        'INSERT INTO assignments (id, title, description, owner_id, classes_json, max_marks, deadline, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        input.title,
        input.description,
        input.ownerId,
        JSON.stringify(input.classes),
        input.maxMarks,
        input.deadline,
        now,
        now,
      );
    return {
      id,
      title: input.title,
      description: input.description,
      ownerId: input.ownerId,
      classes: input.classes,
      maxMarks: input.maxMarks,
      deadline: input.deadline,
      createdAt: now,
      updatedAt: now,
    };
  }

  listAssignments(): readonly AssignmentRecord[] {
    const rows = this.db
      .query(
        'SELECT id, title, description, owner_id, classes_json, max_marks, deadline, created_at, updated_at FROM assignments ORDER BY deadline ASC',
      )
      .all() as {
      id: string;
      title: string;
      description: string;
      owner_id: string;
      classes_json: string;
      max_marks: number;
      deadline: string;
      created_at: string;
      updated_at: string;
    }[];
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      ownerId: row.owner_id,
      classes: JSON.parse(row.classes_json) as string[],
      maxMarks: row.max_marks,
      deadline: row.deadline,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  getAssignment(id: string): AssignmentRecord | null {
    const row = this.db
      .query(
        'SELECT id, title, description, owner_id, classes_json, max_marks, deadline, created_at, updated_at FROM assignments WHERE id = ?',
      )
      .get(id) as {
      id: string;
      title: string;
      description: string;
      owner_id: string;
      classes_json: string;
      max_marks: number;
      deadline: string;
      created_at: string;
      updated_at: string;
    } | null;
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      ownerId: row.owner_id,
      classes: JSON.parse(row.classes_json) as string[],
      maxMarks: row.max_marks,
      deadline: row.deadline,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  upsertSubmission(
    assignmentId: string,
    studentId: string,
    files: readonly SubmissionFile[],
  ): SubmissionRecord {
    const existing = this.getSubmission(assignmentId, studentId);
    const id = existing?.id ?? crypto.randomUUID();
    const submittedAt = new Date().toISOString();
    this.db
      .query(
        `INSERT INTO submissions (id, assignment_id, student_id, files_json, grade, feedback, submitted_at)
         VALUES (?, ?, ?, ?, NULL, NULL, ?)
         ON CONFLICT(assignment_id, student_id)
         DO UPDATE SET files_json = excluded.files_json,
                       submitted_at = excluded.submitted_at,
                       grade = NULL,
                       feedback = NULL`,
      )
      .run(id, assignmentId, studentId, JSON.stringify(files), submittedAt);
    return {
      id,
      assignmentId,
      studentId,
      files,
      grade: null,
      feedback: null,
      submittedAt,
    };
  }

  getSubmission(assignmentId: string, studentId: string): SubmissionRecord | null {
    const row = this.db
      .query(
        'SELECT id, assignment_id, student_id, files_json, grade, feedback, submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?',
      )
      .get(assignmentId, studentId) as {
      id: string;
      assignment_id: string;
      student_id: string;
      files_json: string;
      grade: number | null;
      feedback: string | null;
      submitted_at: string;
    } | null;
    if (!row) return null;
    return {
      id: row.id,
      assignmentId: row.assignment_id,
      studentId: row.student_id,
      files: JSON.parse(row.files_json) as SubmissionFile[],
      grade: row.grade,
      feedback: row.feedback,
      submittedAt: row.submitted_at,
    };
  }

  listSubmissions(assignmentId: string): readonly SubmissionRecord[] {
    const rows = this.db
      .query(
        'SELECT id, assignment_id, student_id, files_json, grade, feedback, submitted_at FROM submissions WHERE assignment_id = ? ORDER BY submitted_at DESC',
      )
      .all(assignmentId) as {
      id: string;
      assignment_id: string;
      student_id: string;
      files_json: string;
      grade: number | null;
      feedback: string | null;
      submitted_at: string;
    }[];
    return rows.map((row) => ({
      id: row.id,
      assignmentId: row.assignment_id,
      studentId: row.student_id,
      files: JSON.parse(row.files_json) as SubmissionFile[],
      grade: row.grade,
      feedback: row.feedback,
      submittedAt: row.submitted_at,
    }));
  }

  gradeSubmission(
    assignmentId: string,
    studentId: string,
    grade: number,
    feedback: string | null,
  ): boolean {
    const res = this.db
      .query('UPDATE submissions SET grade = ?, feedback = ? WHERE assignment_id = ? AND student_id = ?')
      .run(grade, feedback, assignmentId, studentId);
    return res.changes > 0;
  }

  close(): void {
    this.db.close();
  }
}
