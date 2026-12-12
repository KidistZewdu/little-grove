export const browserDemo = import.meta.env.MODE === 'browser-demo';

export type Role = 'admin' | 'teacher' | 'parent';
export type Status = 'present' | 'late' | 'absent';
export type Category = 'Community' | 'Reminder' | 'Event';
export type User = { id: number; name: string; role: Role };
export type Student = { id: number; name: string; classId: number };
export type Classroom = { id: number; name: string; teacherId: number | null; teacherName: string | null; room?: string | null };
export type Attendance = { studentId: number; date: string; status: Status };
export type AnnouncementAudience = { type: 'all' } | { type: 'class'; classId: number };
export type Announcement = {
  id: number;
  title: string;
  body: string;
  date: string;
  author: string;
  category?: Category;
  audience: AnnouncementAudience;
  audienceClassName: string | null;
};
export type Family = { id: number; name: string; email: string; studentIds: number[] };
export type Workspace = {
  today: string;
  students: Student[];
  classes: Classroom[];
  attendance: Attendance[];
  announcements: Announcement[];
  teachers: { id: number; name: string }[];
  families: Family[];
};
export const roleLabels = { admin: 'Administrator', teacher: 'Teacher', parent: 'Parent' };
export const statuses: Status[] = ['present', 'late', 'absent'];
export const statusLabels = { present: 'Present', late: 'Late', absent: 'Absent' };
export const categories: Category[] = ['Community', 'Reminder', 'Event'];

export function formatDate(date: string, options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) {
  return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(new Date(date.slice(0, 10) + 'T12:00:00Z'));
}

export function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
}

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = import.meta.env.MODE === 'browser-demo'
    ? await (await import('./demo-browser.mjs')).browserRequest(path, method, body)
    : await serverRequest(path, method, body);
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(data?.error ?? data?.message ?? 'Little Grove could not complete the request. Please try again.', response.status);
  }
  if (!data) throw new Error('Little Grove received an unexpected response. Please try again.');
  return data as T;
}

async function serverRequest(path: string, method: string, body?: unknown) {
  try {
    return await fetch('/api/' + path, {
      method,
      credentials: 'same-origin',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error('Could not reach Little Grove. Check that the local server is running and try again.');
  }
}
