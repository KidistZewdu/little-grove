import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CalendarCheck2, ChevronDown, FileText, GraduationCap, Megaphone, Plus, Save, Search, Send, Sparkles } from 'lucide-react';
import { AnnouncementItem, ClassCard, Empty } from './dashboard';
import draftOptions from './draft-options.json' with { type: 'json' };
import { browserDemo, categories, formatDate, initials, request, statuses, statusLabels, type AnnouncementAudience, type Category, type Classroom, type Family, type Student, type Status, type User, type Workspace } from './model';

export type Mutate = (path: string, method: 'POST' | 'PATCH', body: unknown, message: string) => Promise<boolean>;

export function PageHeading({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{children}</div>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

function FormPanel({ title, children, onSubmit }: { title: string; children: ReactNode; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <section className="panel"><div className="panel-header"><h2>{title}</h2></div><form className="panel-body form-grid" onSubmit={onSubmit}>{children}</form></section>;
}

function FormActions({ busy, cancel, label }: { busy: boolean; cancel: () => void; label: string }) {
  return <div className="form-actions"><button className="button secondary" type="button" onClick={cancel} disabled={busy}>Cancel</button><button className="button primary" disabled={busy}><Save size={16} aria-hidden="true" />{busy ? 'Saving…' : label}</button></div>;
}

function ClassOptions({ classes }: { classes: Classroom[] }) {
  return <>{classes.map(classroom => <option key={classroom.id} value={classroom.id}>{classroom.name}</option>)}</>;
}

export function StudentsPage({ data, user, mutate, busy }: { data: Workspace; user: User; mutate: Mutate; busy: boolean }) {
  const [query, setQuery] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [editor, setEditor] = useState<Student | 'new' | null>(null);
  const editable = user.role === 'admin';
  const matches = data.students.filter(student => (!classFilter || student.classId === Number(classFilter)) && student.name.toLowerCase().includes(query.trim().toLowerCase()));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const existing = editor && editor !== 'new' ? editor : null;
    const ok = await mutate(existing ? 'students/' + existing.id : 'students', existing ? 'PATCH' : 'POST',
      { name: String(form.get('name')).trim(), classId: Number(form.get('classId')) }, existing ? 'Student updated.' : 'Student added.');
    if (ok) {
      setEditor(null);
      setQuery('');
      setClassFilter('');
    }
  }

  return <>
    <PageHeading title="Students" description={editable ? 'Manage the student directory and class assignments.' : 'Browse students in your assigned classes.'}>
      {editable && <button type="button" className="button primary" disabled={busy || data.classes.length === 0} onClick={() => setEditor('new')}><Plus size={18} aria-hidden="true" /> Add student</button>}
    </PageHeading>
    {editor && <FormPanel key={editor === 'new' ? editor : editor.id} title={editor === 'new' ? 'Add student' : 'Edit student'} onSubmit={save}>
      <Field label="Full name"><input name="name" autoFocus required maxLength={100} defaultValue={editor === 'new' ? '' : editor.name} /></Field>
      <Field label="Class"><select name="classId" required defaultValue={editor === 'new' ? '' : editor.classId}><option value="" disabled>Choose a class</option><ClassOptions classes={data.classes} /></select></Field>
      <FormActions busy={busy} cancel={() => setEditor(null)} label="Save student" />
    </FormPanel>}
    <section className="panel">
      <div className="panel-header"><div><h2>Student directory</h2><p>{matches.length} {matches.length === 1 ? 'student' : 'students'}</p></div></div>
      <div className="panel-body">
        <div className="filter-row">
          <label className="search-field"><Search size={17} aria-hidden="true" /><input aria-label="Search students" placeholder="Search by name" type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <select aria-label="Filter by class" value={classFilter} onChange={event => setClassFilter(event.target.value)}><option value="">All classes</option><ClassOptions classes={data.classes} /></select>
        </div>
        {matches.length ? <div className="table-wrap"><table className="data-table">
          <thead><tr><th scope="col">Student</th><th scope="col">Class</th>{editable && <th scope="col">Actions</th>}</tr></thead>
          <tbody>{matches.map(student => <tr key={student.id}>
            <td><span className="person"><span className="avatar" aria-hidden="true">{initials(student.name)}</span><strong>{student.name}</strong></span></td>
            <td>{data.classes.find(classroom => classroom.id === student.classId)?.name ?? 'Unassigned'}</td>
            {editable && <td><button type="button" className="button quiet" aria-label={'Edit ' + student.name} disabled={busy} onClick={() => setEditor(student)}>Edit</button></td>}
          </tr>)}</tbody>
        </table></div> : <Empty title={data.students.length ? 'No matching students' : 'No students yet'} detail={
          data.students.length ? 'Try a different name or class.' : editable && data.classes.length === 0 ? 'Add a class before adding a student.' : 'Students will appear here once they are enrolled.'} />}
      </div>
    </section>
  </>;
}

export function ClassesPage({ data, user, mutate, busy }: { data: Workspace; user: User; mutate: Mutate; busy: boolean }) {
  const [editor, setEditor] = useState<Classroom | 'new' | null>(null);
  const editable = user.role === 'admin';
  const selected = editor && editor !== 'new' ? editor : null;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const ok = await mutate(selected ? 'classes/' + selected.id : 'classes', selected ? 'PATCH' : 'POST', {
      name: String(form.get('name')).trim(),
      room: String(form.get('room')).trim(),
      teacherId: form.get('teacherId') ? Number(form.get('teacherId')) : null,
    }, selected ? 'Class updated.' : 'Class added.');
    if (ok) setEditor(null);
  }

  return <>
    <PageHeading title="Classes" description={editable ? 'Manage classrooms and teaching assignments.' : 'See the classes assigned to you.'}>
      {editable && <button type="button" className="button primary" disabled={busy} onClick={() => setEditor('new')}><Plus size={18} aria-hidden="true" /> Add class</button>}
    </PageHeading>
    {editor && <FormPanel key={selected?.id ?? 'new'} title={selected ? 'Edit class' : 'Add class'} onSubmit={save}>
      <Field label="Class name"><input name="name" autoFocus required defaultValue={selected?.name ?? ''} maxLength={100} /></Field>
      <Field label="Room"><input name="room" defaultValue={selected?.room ?? ''} maxLength={60} placeholder="Optional" /></Field>
      <Field label="Teacher"><select name="teacherId" defaultValue={selected?.teacherId ?? ''}><option value="">Unassigned</option>{data.teachers.map(teacher => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}</select></Field>
      <FormActions busy={busy} cancel={() => setEditor(null)} label="Save class" />
    </FormPanel>}
    <section className="panel">
      <div className="panel-header"><div><h2>Class directory</h2><p>{data.classes.length} {data.classes.length === 1 ? 'class' : 'classes'}</p></div></div>
      <div className="panel-body">
        {data.classes.length ? <div className="class-grid">{data.classes.map(classroom => <ClassCard key={classroom.id} classroom={classroom} students={data.students.filter(student => student.classId === classroom.id).length} edit={editable ? () => { if (!busy) setEditor(classroom); } : undefined} />)}</div> :
          <Empty title="No classes yet" detail={editable ? 'Add a class to start enrolling students.' : 'Your assigned classes will appear here.'} />}
      </div>
    </section>
  </>;
}

export function FamiliesPage({ data, mutate, busy }: { data: Workspace; mutate: Mutate; busy: boolean }) {
  const [editor, setEditor] = useState<Family | 'new' | null>(null);
  const existing = editor === 'new' ? null : editor;
  const studentNames = new Map(data.students.map(student => [student.id, student.name]));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = {
      name: String(form.get('name')).trim(),
      email: String(form.get('email')).trim(),
      studentIds: form.getAll('studentId').map(Number),
      ...(!existing && !browserDemo && { password: String(form.get('password')) }),
    };
    const saved = await mutate(existing ? 'families/' + existing.id : 'families', existing ? 'PATCH' : 'POST',
      values, existing ? 'Family account updated.' : 'Family account created.');
    if (saved) setEditor(null);
  }

  return <>
    <PageHeading title="Families" description={browserDemo ? 'Practice adding families and linking children. Use a fictional email address.' : 'Create parent sign-ins and choose which children each family can see.'}>
      <button type="button" className="button primary" disabled={busy} onClick={() => setEditor('new')}><Plus size={18} aria-hidden="true" /> Add family</button>
    </PageHeading>
    {editor && <FormPanel key={existing?.id ?? 'new'} title={existing ? 'Edit family' : 'Add family'} onSubmit={save}>
      <Field label="Parent or guardian name"><input name="name" autoFocus required maxLength={100} defaultValue={existing?.name ?? ''} /></Field>
      <Field label="Email address"><input name="email" type="email" required maxLength={254} defaultValue={existing?.email ?? ''} /></Field>
      {!existing && !browserDemo && <Field label="Initial password"><input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /><small className="muted">Use at least 12 characters.</small></Field>}
      <fieldset className="full-width family-students" disabled={busy}>
        <legend>Linked children</legend>
        {data.students.length ? data.students.map(student => <label key={student.id}>
          <input type="checkbox" name="studentId" value={student.id} defaultChecked={existing?.studentIds.includes(student.id)} /> {student.name}
        </label>) : <p className="muted">Add a student before linking a child.</p>}
      </fieldset>
      <FormActions busy={busy} cancel={() => setEditor(null)} label={existing ? 'Save family' : 'Create family account'} />
    </FormPanel>}
    <section className="panel">
      <div className="panel-header"><div><h2>Family accounts</h2><p>{data.families.length} {data.families.length === 1 ? 'account' : 'accounts'}</p></div></div>
      <div className="panel-body">
        {data.families.length ? <div className="table-wrap"><table className="data-table">
          <thead><tr><th scope="col">Parent or guardian</th><th scope="col">Linked children</th><th scope="col">Actions</th></tr></thead>
          <tbody>{data.families.map(family => <tr key={family.id}>
            <td><strong>{family.name}</strong><div className="muted">{family.email}</div></td>
            <td>{family.studentIds.map(studentId => studentNames.get(studentId)).filter(Boolean).join(', ') || 'No linked children'}</td>
            <td><button className="button quiet" type="button" aria-label={'Edit ' + family.name} disabled={busy} onClick={() => setEditor(family)}>Edit</button></td>
          </tr>)}</tbody>
        </table></div> : <Empty title="No family accounts yet" detail="Add a family to open the parent portal for them." />}
      </div>
    </section>
  </>;
}

type AttendanceDraft = Record<number, Status>;

function Register({ data, date, classId, busy, mutate, changes, setChanges }: { data: Workspace; date: string; classId: string; busy: boolean; mutate: Mutate; changes: AttendanceDraft; setChanges: (next: AttendanceDraft) => void }) {
  const students = data.students.filter(student => !classId || student.classId === Number(classId));
  const saved = new Map(data.attendance.filter(record => record.date === date).map(record => [record.studentId, record.status]));
  const records = data.students.flatMap(student => changes[student.id] && changes[student.id] !== saved.get(student.id) ? [{ studentId: student.id, status: changes[student.id] }] : []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (records.length && await mutate('attendance', 'POST', { date, records }, 'Attendance saved.')) setChanges({});
  }

  if (!date) return <Empty title="Select a date" detail="Choose a date to open the attendance register." />;
  if (!students.length) return <Empty title="No students in this register" detail="Choose another class or ask an administrator to add students." />;
  return <form onSubmit={save}>
    <div className="table-wrap"><table className="data-table">
      <thead><tr><th scope="col">Student</th><th scope="col">Class</th><th scope="col">Status</th></tr></thead>
      <tbody>{students.map(student => <tr key={student.id}>
        <td><strong>{student.name}</strong></td><td>{data.classes.find(classroom => classroom.id === student.classId)?.name}</td>
        <td><select className="status-select" aria-label={'Attendance for ' + student.name} value={changes[student.id] ?? saved.get(student.id) ?? ''} disabled={busy}
          onChange={event => setChanges({ ...changes, [student.id]: event.target.value as Status })}>
          <option value="" disabled>Unmarked</option>{statuses.map(status => <option key={status} value={status}>{statusLabels[status]}</option>)}
        </select></td>
      </tr>)}</tbody>
    </table></div>
    <div className="form-actions"><span className="muted">{records.length ? records.length + ' unsaved ' + (records.length === 1 ? 'change' : 'changes') + ' for this date' : 'All changes saved'}</span><button className="button primary" disabled={busy || !records.length}><Save size={16} aria-hidden="true" />{busy ? 'Saving…' : 'Save attendance'}</button></div>
  </form>;
}

function History({ data }: { data: Workspace }) {
  const [studentId, setStudentId] = useState('');
  const [date, setDate] = useState('');
  const students = new Map(data.students.map(student => [student.id, student]));
  const rows = data.attendance.filter(record => (!studentId || record.studentId === Number(studentId)) && (!date || record.date === date));
  return <section className="panel" id="history">
    <div className="panel-header"><div><h2>Attendance history</h2><p>Review previously recorded attendance.</p></div><CalendarCheck2 size={21} aria-hidden="true" /></div>
    <div className="panel-body">
      <div className="filter-row">
        <Field label="Student"><select value={studentId} onChange={event => setStudentId(event.target.value)}>
          <option value="">All students</option>{data.students.map(student => <option key={student.id} value={student.id}>{student.name}</option>)}
        </select></Field>
        <Field label="Date"><input type="date" value={date} max={data.today} onChange={event => setDate(event.target.value)} /></Field>
      </div>
      {rows.length ? <div className="table-wrap"><table className="data-table">
        <thead><tr><th scope="col">Date</th><th scope="col">Student</th><th scope="col">Status</th></tr></thead>
        <tbody>{rows.map(record => <tr key={record.date + '/' + record.studentId}>
          <td>{formatDate(record.date, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td>{students.get(record.studentId)?.name}</td><td><span className={'badge ' + record.status}>{statusLabels[record.status]}</span></td>
        </tr>)}</tbody>
      </table></div> : <Empty title="No attendance records" detail={date || studentId ? 'Try changing the date or student filter.' : 'Recorded attendance will appear here.'} />}
    </div>
  </section>;
}

export function AttendancePage({ data, user, mutate, busy }: { data: Workspace; user: User; mutate: Mutate; busy: boolean }) {
  const [date, setDate] = useState(data.today);
  const [classId, setClassId] = useState('');
  const [drafts, setDrafts] = useState<Record<string, AttendanceDraft>>({});
  const parent = user.role === 'parent';
  return <>
    <PageHeading title="Attendance" description={parent ? 'Review attendance for the children linked to your account.' : 'Record the daily register or review previous entries.'}>
      {!parent && <button className="button secondary" type="button" onClick={() => document.getElementById('history')?.scrollIntoView()}><ChevronDown size={16} aria-hidden="true" /> View history</button>}
    </PageHeading>
    {!parent && <section className="panel">
      <div className="panel-header"><div><h2>Daily register</h2><p>Choose a date and mark each student’s status.</p></div></div>
      <div className="panel-body">
        <div className="filter-row">
          <Field label="Register date"><input type="date" max={data.today} value={date} disabled={busy} onChange={event => setDate(event.target.value)} /></Field>
          <Field label="Class"><select value={classId} disabled={busy} onChange={event => setClassId(event.target.value)}><option value="">All classes</option><ClassOptions classes={data.classes} /></select></Field>
        </div>
        <Register data={data} date={date} classId={classId} busy={busy} mutate={mutate} changes={drafts[date] ?? {}}
          setChanges={changes => setDrafts(current => ({ ...current, [date]: changes }))} />
      </div>
    </section>}
    <History data={data} />
  </>;
}

export function ChildrenPage({ data }: { data: Workspace }) {
  return <>
    <PageHeading title="My children" description="Class and attendance details for your family." />
    <section className="panel">
      <div className="panel-header"><h2>Children linked to your account</h2></div>
      <div className="panel-body">{data.students.length ? <div className="class-grid">{data.students.map(student => {
        const classroom = data.classes.find(item => item.id === student.classId);
        const mark = data.attendance.find(record => record.studentId === student.id && record.date === data.today);
        return <article key={student.id} className="class-card"><span className="class-icon peach"><GraduationCap size={22} aria-hidden="true" /></span>
          <div className="class-meta"><h3>{student.name}</h3><p>{classroom?.name}{classroom?.teacherName && ' · ' + classroom.teacherName}</p><span className={'badge ' + (mark?.status ?? 'unmarked')}>{mark ? statusLabels[mark.status] + ' today' : 'Unmarked today'}</span></div>
        </article>;
      })}</div> : <Empty title="No linked children" detail="Contact the kindergarten office to check your family’s account." />}</div>
    </section>
  </>;
}

type DraftSuggestion = { source: 'ai' | 'template'; title: string; body: string };
type SavedAnnouncementDraft = { id: number; title: string; body: string; category: Category; audience: AnnouncementAudience | null; updatedAt: string };
const draftsPath = 'announcement-drafts';
const draftDateFormatter = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

function AnnouncementComposer({ draft, classes, canPublishSchoolwide, mutate, busy, close, onSaved, onPublished }: {
  draft?: SavedAnnouncementDraft;
  classes: Classroom[];
  canPublishSchoolwide: boolean;
  mutate: Mutate;
  busy: boolean;
  close: () => void;
  onSaved: () => void;
  onPublished: () => void;
}) {
  const [category, setCategory] = useState<Category>(draft?.category ?? 'Community');
  const [topic, setTopic] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [location, setLocation] = useState('');
  const [title, setTitle] = useState(draft?.title ?? '');
  const [body, setBody] = useState(draft?.body ?? '');
  const [audience, setAudience] = useState<AnnouncementAudience | null>(draft?.audience ?? null);
  const [requesting, setRequesting] = useState(false);
  const [writing, setWriting] = useState<'save' | 'publish' | null>(null);
  const [saveError, setSaveError] = useState('');
  const [suggestion, setSuggestion] = useState<DraftSuggestion | null>(null);
  const [draftStatus, setDraftStatus] = useState('');
  const [draftError, setDraftError] = useState('');
  const titleInput = useRef<HTMLInputElement>(null);
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const writingRef = useRef(false);
  const locked = busy || writing !== null;
  const savedPath = draft ? draftsPath + '/' + draft.id : draftsPath;
  const selectedClass = audience?.type === 'class' ? classes.find(item => item.id === audience.classId) : undefined;
  const schoolwideSelected = canPublishSchoolwide && audience?.type === 'all';
  const audienceValue = schoolwideSelected ? 'all' : selectedClass ? String(selectedClass.id) : '';
  const selectedAudience = audienceValue ? audience : null;

  function clearSuggestion() {
    setSuggestion(null);
    setDraftStatus('');
    setDraftError('');
  }

  function useDraft(suggestion: DraftSuggestion) {
    setTitle(suggestion.title);
    setBody(suggestion.body);
    setSuggestion(null);
    setDraftStatus(suggestion.source === 'ai'
      ? 'AI draft added to the editor. Review the details before publishing.'
      : 'Sample template added to the editor. Customize it before publishing.');
  }

  async function getDraft() {
    if (writingRef.current) return;
    clearSuggestion();
    if (!topic) {
      setDraftError('Choose a topic to request a draft.');
      return;
    }
    setRequesting(true);
    try {
      const suggestion = await request<DraftSuggestion>('announcements/draft', 'POST', {
        category, topic, ...(date && { date }), ...(time && { time }), ...(location && { location }),
      });
      if (suggestion.source === 'ai' && !titleInput.current?.value && !messageInput.current?.value) {
        useDraft(suggestion);
      } else {
        setSuggestion(suggestion);
      }
    } catch (failure) {
      setDraftError((failure as Error).message);
    } finally {
      setRequesting(false);
    }
  }

  async function save() {
    if (locked || requesting || writingRef.current) return;
    writingRef.current = true;
    setWriting('save');
    setSaveError('');
    try {
      await request<{ draft: SavedAnnouncementDraft }>(savedPath, draft ? 'PATCH' : 'POST', { title, body, category, audience: selectedAudience });
      onSaved();
    } catch (failure) {
      setSaveError((failure as Error).message);
    } finally {
      writingRef.current = false;
      setWriting(null);
    }
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || requesting || writingRef.current || !selectedAudience) return;
    writingRef.current = true;
    setWriting('publish');
    setSaveError('');
    try {
      const path = draft ? savedPath + '/publish' : 'announcements';
      if (await mutate(path, 'POST', { title, body, category, audience: selectedAudience }, 'Announcement published.')) onPublished();
    } finally {
      writingRef.current = false;
      setWriting(null);
    }
  }

  return <FormPanel title={draft ? 'Edit draft' : 'New announcement'} onSubmit={publish}>
    <Field label="Title"><input ref={titleInput} name="title" autoFocus required maxLength={120} disabled={locked} value={title} onChange={event => setTitle(event.target.value)} /></Field>
    <Field label="Announcement type"><select name="category" value={category} disabled={locked || requesting} onChange={event => {
      setCategory(event.target.value as Category);
      setTopic('');
      clearSuggestion();
    }}>{categories.map(item => <option key={item}>{item}</option>)}</select></Field>
    <fieldset className="draft-assistant full-width" disabled={locked || requesting}>
      <legend>Drafting assistant</legend>
      <p className="muted">{browserDemo ? 'Create a sample template from the selected details.' : 'Only the announcement type, topic, date, time and location go to the AI service.'}</p>
      <div className="draft-fields">
        <Field label="Topic"><select value={topic} onChange={event => { setTopic(event.target.value); clearSuggestion(); }}>
          <option value="">Choose a topic</option>
          {draftOptions.topics[category].map(item => <option key={item}>{item}</option>)}
        </select></Field>
        <Field label="Location (optional)"><select value={location} onChange={event => { setLocation(event.target.value); clearSuggestion(); }}>
          <option value="">Choose a location</option>
          {draftOptions.locations.map(item => <option key={item}>{item}</option>)}
        </select></Field>
        <Field label="Date (optional)"><input type="date" value={date} onChange={event => { setDate(event.target.value); clearSuggestion(); }} /></Field>
        <Field label="Time (optional)"><input type="time" value={time} onChange={event => { setTime(event.target.value); clearSuggestion(); }} /></Field>
      </div>
      <div className="row-actions">
        <button type="button" className="button secondary" onClick={() => void getDraft()}><Sparkles size={17} aria-hidden="true" />{browserDemo ? 'Preview sample template' : 'Draft with AI'}</button>
        {requesting && <span role="status" className="muted">Requesting a draft…</span>}
      </div>
      {draftError && <div className="error" role="alert">{draftError} You can still write and publish manually.</div>}
      {draftStatus && <p className="success" role="status">{draftStatus}</p>}
      {suggestion && <div className="draft-preview">
        <div role="status">
          <strong>{suggestion.source === 'template' ? 'Sample template' : 'AI draft ready'}</strong>
          {suggestion.source === 'template' && <p className="muted">{browserDemo ? 'Customize this template before publishing.' : 'AI drafting is unavailable. You can use this template or keep writing manually.'}</p>}
        </div>
        <strong>{suggestion.title}</strong>
        <p className="draft-preview-body">{suggestion.body}</p>
        <button type="button" className="button secondary" onClick={() => useDraft(suggestion)}>
          {suggestion.source === 'template' ? (title || body ? 'Replace editor text with sample template' : 'Use sample template') : (title || body ? 'Replace editor text with AI draft' : 'Use AI draft')}
        </button>
      </div>}
    </fieldset>
    <div className="full-width"><Field label="Message"><textarea ref={messageInput} name="body" required rows={5} maxLength={2400} disabled={locked} value={body} onChange={event => setBody(event.target.value)} /></Field><p className="muted">Keep the announcement free of personal details.</p></div>
    <div className="full-width">
      <Field label="Audience">
        <select name="audience" required disabled={locked} aria-describedby="announcement-audience-help" value={audienceValue}
          onChange={event => {
            const value = event.target.value;
            setAudience(value === 'all' ? { type: 'all' } : value ? { type: 'class', classId: Number(value) } : null);
          }}>
          <option value="">Choose an audience</option>
          {canPublishSchoolwide && <option value="all">All families</option>}
          {classes.map(classroom => <option key={classroom.id} value={classroom.id}>{classroom.name}</option>)}
        </select>
      </Field>
      <p id="announcement-audience-help" className="muted" aria-live="polite">
        {selectedClass ? 'Families with children in ' + selectedClass.name + ' will see this notice after you publish.' :
          schoolwideSelected ? 'All families will see this notice after you publish.' :
          !canPublishSchoolwide && !classes.length ? 'You can save a draft now and publish when you have an assigned class.' :
          audience ? 'Choose a new audience before publishing.' : 'Choose an audience before publishing. You can save a draft without choosing one.'}
      </p>
    </div>
    {saveError && <p className="error" role="alert">{saveError}</p>}
    <div className="form-actions">
      <button className="button secondary" type="button" onClick={close} disabled={locked}>Cancel</button>
      <button className="button secondary" type="button" onClick={() => void save()} disabled={locked || requesting}><Save size={16} aria-hidden="true" />{writing === 'save' ? 'Saving draft…' : 'Save draft'}</button>
      <button className="button primary" type="submit" disabled={locked || requesting}><Send size={16} aria-hidden="true" />{writing === 'publish' ? 'Publishing…' : 'Publish announcement'}</button>
    </div>
  </FormPanel>;
}

function SavedDraftsPanel({ disabled, classes, onOpen }: { disabled: boolean; classes: Classroom[]; onOpen: (draft: SavedAnnouncementDraft) => void }) {
  const [drafts, setDrafts] = useState<SavedAnnouncementDraft[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [opening, setOpening] = useState<number | null>(null);
  const [openError, setOpenError] = useState('');

  useEffect(() => {
    let current = true;
    request<{ drafts: SavedAnnouncementDraft[] }>(draftsPath)
      .then(result => { if (current) setDrafts(result.drafts); })
      .catch(failure => { if (current) setLoadError((failure as Error).message); });
    return () => { current = false; };
  }, [attempt]);

  async function openDraft(id: number) {
    setOpening(id);
    setOpenError('');
    try {
      const { draft } = await request<{ draft: SavedAnnouncementDraft }>(draftsPath + '/' + id);
      onOpen(draft);
    } catch (failure) {
      setOpenError((failure as Error).message);
    } finally {
      setOpening(null);
    }
  }

  function retry() {
    setLoadError('');
    setAttempt(current => current + 1);
  }

  return <section className="panel">
    <div className="panel-header"><div><h2>My drafts</h2><p>Only you can open these saved announcements.</p></div><FileText size={21} aria-hidden="true" /></div>
    <div className="panel-body">
      {loadError && <div className="error" role="alert"><span>{loadError}</span><button type="button" className="button secondary" onClick={retry}>Try again</button></div>}
      {openError && <div className="error" role="alert">{openError}</div>}
      {!drafts && !loadError && <p className="state" role="status">Loading your drafts…</p>}
      {drafts?.length === 0 && <Empty title="No saved drafts" detail="Start a new announcement and choose Save draft to come back to it later." />}
      {!!drafts?.length && <ul className="draft-list">{drafts.map(draft => {
        const title = draft.title || 'Untitled announcement';
        const audience = draft.audience;
        const audienceLabel = audience?.type === 'all' ? 'All families' : audience?.type === 'class'
          ? (classes.find(classroom => classroom.id === audience.classId)?.name ?? 'Choose a new audience') : 'Audience needed';
        return <li key={draft.id} className="draft-list-item">
          <div><h3>{title}</h3><p className="muted">{draft.category} · {audienceLabel} · Updated <time dateTime={draft.updatedAt}>{draftDateFormatter.format(new Date(draft.updatedAt))}</time></p></div>
          <button type="button" className="button secondary" aria-label={'Open draft: ' + title} disabled={disabled || opening !== null}
            onClick={() => void openDraft(draft.id)}>{opening === draft.id ? 'Opening…' : 'Open draft'}</button>
        </li>;
      })}</ul>}
    </div>
  </section>;
}

export function AnnouncementsPage({ data, user, mutate, busy }: { data: Workspace; user: User; mutate: Mutate; busy: boolean }) {
  const [editor, setEditor] = useState<'new' | SavedAnnouncementDraft | null>(null);
  const [view, setView] = useState<'noticeboard' | 'drafts'>('noticeboard');
  const [saved, setSaved] = useState(false);
  const [listVersion, setListVersion] = useState(0);
  const canPublish = user.role === 'admin' || user.role === 'teacher';
  const showDrafts = canPublish && view === 'drafts';

  function draftSaved() {
    setEditor(null);
    setSaved(true);
    setListVersion(current => current + 1);
    setView('drafts');
  }

  function announcementPublished() {
    setEditor(null);
    setSaved(false);
    setView('noticeboard');
  }

  function showView(next: typeof view) {
    setSaved(false);
    setView(next);
  }

  return <>
    <PageHeading title="Announcements" description="News, events, and reminders for the Little Grove community.">
      {canPublish && <button type="button" className="button primary" disabled={busy || !!editor} onClick={() => { setSaved(false); setEditor('new'); }}><Plus size={18} aria-hidden="true" /> New announcement</button>}
    </PageHeading>
    {canPublish && <nav className="announcement-views" aria-label="Announcement views">
      <button type="button" className="button secondary" aria-pressed={!showDrafts} onClick={() => showView('noticeboard')}><Megaphone size={16} aria-hidden="true" />Noticeboard</button>
      <button type="button" className="button secondary" aria-pressed={showDrafts} onClick={() => showView('drafts')}><FileText size={16} aria-hidden="true" />My drafts</button>
    </nav>}
    {canPublish && editor && <AnnouncementComposer key={editor === 'new' ? editor : editor.id} draft={editor === 'new' ? undefined : editor}
      classes={data.classes} canPublishSchoolwide={user.role === 'admin'} mutate={mutate} busy={busy} close={() => setEditor(null)} onSaved={draftSaved} onPublished={announcementPublished} />}
    {showDrafts && saved && <p className="success" role="status">Draft saved.</p>}
    {showDrafts ? <SavedDraftsPanel key={listVersion} disabled={busy || !!editor} classes={data.classes}
      onOpen={draft => { setSaved(false); setEditor(current => current ?? draft); }} /> : <section className="panel">
      <div className="panel-header"><h2>School noticeboard</h2><Megaphone size={21} aria-hidden="true" /></div>
      <div className="panel-body">
        {data.announcements.length ? <div className="announcement-list full-announcements">{data.announcements.map(item => <AnnouncementItem key={item.id} item={item} full />)}</div> :
          <Empty title="No announcements yet" detail="School updates will appear here as soon as they are published." />}
      </div>
    </section>}
  </>;
}
