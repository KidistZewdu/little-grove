import { ArrowRight, Bell, CalendarCheck2, GraduationCap, LayoutGrid, Megaphone, Sprout, Users } from 'lucide-react';
import { formatDate, statuses, statusLabels, type Announcement, type Classroom, type User, type Workspace } from './model';

export function Empty({ title, detail }: { title: string; detail: string }) {
  return <div className="state"><Sprout size={24} aria-hidden="true" /><strong>{title}</strong><p>{detail}</p></div>;
}

export function Art() {
  return <div className="hero-art" aria-hidden="true">
    <div className="schoolhouse-scene">
      <span className="scene-sun" />
      <span className="scene-cloud cloud-one" />
      <span className="scene-cloud cloud-two" />
      <span className="scene-ground" />
      <span className="scene-path" />
      <span className="scene-tree" />
      <span className="scene-building">
        <span className="scene-roof" />
        <span className="scene-window left" />
        <span className="scene-window right" />
        <span className="scene-door" />
      </span>
      <span className="scene-flowers" />
    </div>
  </div>;
}

export function AnnouncementItem({ item, full = false }: { item: Announcement; full?: boolean }) {
  const Icon = item.category === 'Event' ? CalendarCheck2 : item.category === 'Reminder' ? Bell : Megaphone;
  return <article className="announcement-item">
    <span className={'announcement-icon ' + (item.category === 'Event' ? 'peach' : item.category === 'Reminder' ? 'gold' : 'sage')}><Icon size={19} aria-hidden="true" /></span>
    <div>
      <div className="announcement-meta">
        {item.category ?? 'Community'} <span aria-hidden="true">·</span> {formatDate(item.date)}
        <span aria-hidden="true">·</span> {item.audience?.type === 'class' ? (item.audienceClassName ?? 'Class notice') : 'All families'}
      </div>
      <h3>{item.title}</h3>
      {full && <><p className="announcement-body">{item.body}</p><div className="muted">{item.author}</div></>}
    </div>
  </article>;
}

export function ClassCard({ classroom, students, edit }: { classroom: Classroom; students: number; edit?: () => void }) {
  return <article className="class-card">
    <span className="class-icon sage"><GraduationCap size={23} aria-hidden="true" /></span>
    <div className="class-meta">
      <h3>{classroom.name}</h3>
      <p>{classroom.teacherName ?? 'Teacher unassigned'}{classroom.room ? ' · ' + classroom.room : ''}</p>
      <span>{students} {students === 1 ? 'student' : 'students'}</span>
    </div>
    {edit && <button type="button" className="button quiet" onClick={edit} aria-label={'Edit ' + classroom.name}>Edit</button>}
  </article>;
}

export function Dashboard({ user, data }: { user: User; data: Workspace }) {
  const parent = user.role === 'parent';
  const todays = data.attendance.filter(record => record.date === data.today);
  const counts = {
    present: todays.filter(record => record.status === 'present').length,
    late: todays.filter(record => record.status === 'late').length,
    absent: todays.filter(record => record.status === 'absent').length,
  };
  const unmarked = data.students.length - todays.length;
  const attended = counts.present + counts.late;
  const percentage = todays.length ? Math.round(attended / todays.length * 100) : null;
  const stats = [
    { icon: Users, tone: 'sage', value: data.students.length, label: parent ? 'My children' : 'Students', note: parent ? 'Linked to your account' : 'In your directory', href: parent ? 'children' : 'students' },
    { icon: LayoutGrid, tone: 'peach', value: data.classes.length, label: 'Classes', note: 'In your workspace', href: parent ? 'children' : 'classes' },
    { icon: CalendarCheck2, tone: 'gold', value: percentage === null ? '—' : percentage + '%', label: 'Attendance today', note: todays.length + ' of ' + data.students.length + ' recorded', href: 'attendance' },
    { icon: Megaphone, tone: 'lavender', value: data.announcements.length, label: 'Announcements', note: 'From the school noticeboard', href: 'announcements' },
  ];

  return <div className="overview-grid">
    <section className="hero overview-welcome">
      <div className="hero-copy">
        <h1>Welcome, {user.name.split(' ')[0]}!</h1>
        <p>{parent ? 'See your children’s class details, attendance, and the latest news from Little Grove.' : 'Keep up with classes, take attendance, and share news with families.'}</p>
        <div className="hero-actions"><a className="button primary" href={parent ? '#children' : '#attendance'}>{parent ? 'View my children' : 'Take attendance'} <ArrowRight size={16} aria-hidden="true" /></a></div>
      </div>
      <Art />
    </section>
    <section className="panel overview-snapshot" aria-labelledby="snapshot-title">
      <div className="panel-header"><h2 id="snapshot-title">At a glance</h2></div>
      <div className="stat-grid">
        {stats.map(({ icon: Icon, tone, value, label, note, href }) => <a className="stat-card" href={'#' + href} key={label}>
          <span className={'stat-icon ' + tone}><Icon aria-hidden="true" /></span>
          <span className="stat-value">{value}</span>
          <span className="stat-label">{label}</span>
          <span className="stat-note">{note}</span>
        </a>)}
      </div>
    </section>
    <section className="panel overview-attendance">
      <div className="panel-header"><div><h2>{parent ? 'My children’s attendance' : 'Attendance overview'}</h2><p>{formatDate(data.today, { weekday: 'long', month: 'long', day: 'numeric' })}</p></div><a className="button quiet" href="#attendance/history">View history <ArrowRight size={15} aria-hidden="true" /></a></div>
      <div className="panel-body">
        {todays.length === 0 ? <Empty title="No attendance recorded today" detail={parent ? 'Attendance will appear here once staff record it.' : 'Open Attendance to record today’s register.'} /> :
          <div className="attendance-summary">
            <div><strong>{attended}</strong> <span>attended</span></div>
            <div className="attendance-bar" aria-hidden="true">
              {statuses.map(status => <span key={status} className={status} style={{ flexGrow: counts[status] }} />)}
              {unmarked > 0 && <span className="unmarked" style={{ flexGrow: unmarked }} />}
            </div>
            <ul className="attendance-legend">
              {statuses.map(status => <li key={status}><i className={status} aria-hidden="true" /><span>{statusLabels[status]}</span> <b>{counts[status]}</b></li>)}
              {unmarked > 0 && <li><i className="unmarked" aria-hidden="true" /><span>Unmarked</span> <b>{unmarked}</b></li>}
            </ul>
          </div>}
      </div>
    </section>
    <section className="panel overview-notices">
      <div className="panel-header"><div><h2>Latest announcements</h2><p>News and reminders from Little Grove</p></div><a className="button quiet" href="#announcements">View all <ArrowRight size={15} aria-hidden="true" /></a></div>
      <div className="panel-body">
        {data.announcements.length ? <div className="announcement-list">{data.announcements.slice(0, 3).map(item => <AnnouncementItem key={item.id} item={item} />)}</div> :
          <Empty title="No announcements yet" detail="New school updates will appear here." />}
      </div>
    </section>
    {!parent && <section className="panel overview-classes">
      <div className="panel-header"><div><h2>Your classes</h2><p>{user.role === 'teacher' ? 'Classes assigned to you' : 'Classrooms at Little Grove'}</p></div><a className="button quiet" href="#classes">View classes <ArrowRight size={15} aria-hidden="true" /></a></div>
      <div className="panel-body">{data.classes.length ? <div className="class-grid">
        {data.classes.map(classroom => <ClassCard key={classroom.id} classroom={classroom} students={data.students.filter(student => student.classId === classroom.id).length} />)}
      </div> : <Empty title="No classes yet" detail="Classes will appear here once they are set up." />}</div>
    </section>}
  </div>;
}
