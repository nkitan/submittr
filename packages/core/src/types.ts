export type UserRole = 'admin' | 'teacher' | 'student';

export interface UserRecord {
  readonly id: string;
  readonly username: string;
  readonly role: UserRole;
  readonly classes: readonly string[];
  readonly createdAt: string;
}

export interface AssignmentRecord {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly ownerId: string;
  readonly classes: readonly string[];
  readonly maxMarks: number;
  readonly deadline: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SubmissionFile {
  readonly name: string;
  readonly content: string;
}

export interface SubmissionRecord {
  readonly id: string;
  readonly assignmentId: string;
  readonly studentId: string;
  readonly files: readonly SubmissionFile[];
  readonly grade: number | null;
  readonly feedback: string | null;
  readonly submittedAt: string;
}

export interface AuthTokenPayload {
  readonly sub: string;
  readonly username: string;
  readonly role: UserRole;
  readonly exp: number;
  readonly iat: number;
}

export interface ExecutionRequest {
  readonly language: string;
  readonly code: string;
  readonly stdin?: string;
  readonly timeoutMs?: number;
}

export interface ExecutionResult {
  readonly language: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly durationMs: number;
  readonly timedOut: boolean;
}
