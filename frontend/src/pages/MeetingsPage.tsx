import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Plus, Users } from 'lucide-react';
import { PageTitle } from '../components/ui';
import { useApp } from '../store/AppContext';
import { apiDownload, apiEnabled, apiRequest } from '../utils/api';
import { downloadCsv } from '../utils/csv';

const localDate = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };

export default function MeetingsPage() {
  const { activities, setActivities, contacts, tasks, requirements, role, userName, apiMode, addAudit, notify } = useApp();
  const today = localDate();
  const allowed = new Set((role === 'User' ? contacts.filter(contact => contact.bdOwner === userName) : contacts).map(contact => contact.id));
  const meetings = activities.filter(activity => activity.type.startsWith('Meeting') && activity.contactIds.some(id => allowed.has(id)));
  const scheduleActivities = activities.filter(activity => activity.contactIds.some(id => allowed.has(id)));
  const scheduleTasks = tasks.filter(task => role !== 'User' || task.owner === userName);
  const [month, setMonth] = useState(() => { const date = new Date(`${today}T00:00:00`); return new Date(date.getFullYear(), date.getMonth(), 1); });
  const [selectedDate, setSelectedDate] = useState(today);
  const [view, setView] = useState<'Month'|'Week'|'Day'>('Month');
  const [selectedEvent, setSelectedEvent] = useState<{activity?:typeof activities[number];task?:typeof tasks[number]}|null>(null);
  const [weeklyPlans,setWeeklyPlans]=useState<Array<{id:string;owner:string;week:string;meetings:number;submitted:boolean}>>([]);
  const monthLabel = month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const dateFromKey=(key:string)=>new Date(`${key}T00:00:00`);
  const keyFromDate=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  const weekStart=()=>{const date=dateFromKey(selectedDate);date.setDate(date.getDate()-((date.getDay()+6)%7));return date;};
  const selectedWeekStart=keyFromDate(weekStart());
  useEffect(()=>{
    let active=true;
    if(apiEnabled&&sessionStorage.getItem('bdcrm-api-token')){
      void apiRequest<Array<Record<string,any>>>(`/api/weekly-plans?weekStart=${selectedWeekStart}`).then(rows=>{if(active)setWeeklyPlans(rows.map(row=>({id:String(row.id),owner:String(row.owner),week:String(row.weekStart),meetings:Number(row.goals?.meetings||0),submitted:Boolean(row.submitted)})))}).catch(()=>{if(active)setWeeklyPlans([])});
    }else{
      try{const stored=JSON.parse(localStorage.getItem('bdcrm-gostack-mvp-v1')||'{}');setWeeklyPlans((stored.plans||[]).map((row:{id:string;owner:string;week:string;meetings:number;submitted:boolean})=>({id:row.id,owner:row.owner,week:row.week,meetings:Number(row.meetings||0),submitted:Boolean(row.submitted)})))}catch{setWeeklyPlans([])}
    }
    return()=>{active=false};
  },[selectedWeekStart,role,userName]);
  const calendarDates=useMemo(()=>{
    if(view==='Day')return [dateFromKey(selectedDate)];
    if(view==='Week'){const start=weekStart();return Array.from({length:7},(_,index)=>{const date=new Date(start);date.setDate(start.getDate()+index);return date;});}
    const first=new Date(month.getFullYear(),month.getMonth(),1);const start=new Date(first);start.setDate(first.getDate()-((first.getDay()+6)%7));
    return Array.from({length:42},(_,index)=>{const date=new Date(start);date.setDate(start.getDate()+index);return date;});
  },[month,selectedDate,view]);
  const selectedMeetings = meetings.filter(meeting => meeting.date === selectedDate);
  const selectedActivities = scheduleActivities.filter(activity => activity.date === selectedDate);
  const selectedTasks = scheduleTasks.filter(task => task.dueDate === selectedDate);
  const moveCalendar=(direction:number)=>{
    if(view==='Month'){const next=new Date(month.getFullYear(),month.getMonth()+direction,1);setMonth(next);return;}
    const next=dateFromKey(selectedDate);next.setDate(next.getDate()+direction*(view==='Week'?7:1));const key=keyFromDate(next);setSelectedDate(key);setMonth(new Date(next.getFullYear(),next.getMonth(),1));
  };
  const goToday=()=>{setSelectedDate(today);setMonth(new Date(dateFromKey(today).getFullYear(),dateFromKey(today).getMonth(),1));};
  const selectCalendarDate=(date:Date)=>{setSelectedDate(keyFromDate(date));setMonth(new Date(date.getFullYear(),date.getMonth(),1));};
  const eventsForDate=(date:string)=>scheduleActivities.filter(activity=>activity.date===date).sort((a,b)=>(a.time||'').localeCompare(b.time||''));
  const tasksForDate=(date:string)=>scheduleTasks.filter(task=>task.dueDate===date);
  const dateHeading=view==='Month'?monthLabel:view==='Week'?`${calendarDates[0]?.toLocaleDateString('en-IN',{day:'numeric',month:'short'})} – ${calendarDates[6]?.toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'})}`:dateFromKey(selectedDate).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
  const eventCount=(date:string)=>eventsForDate(date).length+tasksForDate(date).length;
  const compactEvent=(activity:typeof activities[number])=><button type="button" key={activity.id} className="team-calendar-event" onClick={()=>setSelectedEvent({activity})}><b>{activity.meetingLevel?`${activity.meetingLevel} meeting`:activity.type}{activity.time?` | ${activity.time}`:''}</b><span>{activity.summary||activity.type}</span><small>{activity.account||contacts.find(contact=>activity.contactIds.includes(contact.id))?.account||'Client'}</small></button>;
  const compactTask=(task:typeof tasks[number])=><button type="button" key={`task-${task.id}`} className="team-calendar-event is-task" onClick={()=>setSelectedEvent({task})}><b>Follow-up</b><span>{task.title}</span><small>{contacts.find(contact=>contact.id===task.contactId)?.fullName||'Client'}</small></button>;
  function deleteMeeting(meeting: typeof meetings[number]) {
    if (requirements.some(requirement => requirement.sourceMeeting === meeting.id)) { notify('This meeting is linked to a requirement and cannot be deleted.', 'error'); return; }
    if (!window.confirm('Delete this meeting from this browser’s demo data?')) return;
    setActivities(current => current.filter(item => item.id !== meeting.id));
    addAudit({ action: 'Meeting deleted', entityType: 'Activity', recordId: meeting.id, previousValue: JSON.stringify({ date: meeting.date, summary: meeting.summary }) }); notify('Meeting deleted.');
  }
  // Cancelled meetings remain visible in the calendar history, but must not be
  // counted as upcoming or completed in the meeting lists.
  const activeMeetings = meetings.filter(meeting => meeting.status !== 'Cancelled');
  const upcoming = activeMeetings.filter(meeting => meeting.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const past = activeMeetings.filter(meeting => meeting.date < today).sort((a, b) => b.date.localeCompare(a.date));
  const render = (meeting: typeof meetings[number], scheduled: boolean) => <article className={`meeting-card ${scheduled ? 'meeting-upcoming' : ''}`} key={meeting.id}><div className="meeting-date"><b>{new Date(`${meeting.date}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit' })}</b><span>{new Date(`${meeting.date}T00:00:00`).toLocaleDateString('en-IN', { month: 'short' })}</span></div><div className="meeting-info"><div className="meeting-topline"><span className="meeting-level">{meeting.meetingLevel || 'Catch-up'}</span><span className="meeting-kind">{meeting.type.replace('Meeting ', '').replace(/[()]/g, '')}</span><span className="meeting-time">{scheduled ? 'UPCOMING' : 'COMPLETED'}</span></div><h3>{meeting.summary || 'Meeting'}</h3><p>With {meeting.contactIds.map(id => contacts.find(contact => contact.id === id)?.fullName).filter(Boolean).join(', ') || 'Client contact'}</p><div className="meeting-details"><span>Attendees <b>{meeting.attendees || 'Not recorded'}</b></span><span>Outcome <b>{meeting.outcome || 'Pending'}</b></span>{meeting.nextAction && <span>Next step <b>{meeting.nextAction}</b></span>}</div>{!apiMode && <div className="meeting-card-actions"><Link className="btn-ghost" to={`/activities?edit=${encodeURIComponent(meeting.id)}`}>Edit meeting</Link><button className="btn-ghost" onClick={() => deleteMeeting(meeting)}>Delete meeting</button></div>}</div></article>;
  function exportMeetings() {
    if (apiEnabled) { void apiDownload('/api/exports/activities.csv', 'bd-crm-activities.csv').then(() => notify('Meeting export downloaded.')).catch(error => notify(error instanceof Error ? error.message : 'Export could not be downloaded.', 'error')); return; }
    if (downloadCsv('bd-crm-meetings.csv', meetings.map(item => ({ Date: item.date, Contacts: item.contactIds.map(id => contacts.find(contact => contact.id === id)?.fullName).filter(Boolean).join(', '), Level: item.meetingLevel, Type: item.type, Attendees: item.attendees, Outcome: item.outcome, Summary: item.summary })))) notify(`Exported ${meetings.length} meetings.`);
  }
  const agendaItems:{activity?:typeof activities[number];task?:typeof tasks[number]}[]=[...selectedActivities.map(activity=>({activity})),...selectedTasks.map(task=>({task}))];
  const visibleWeekPlans=weeklyPlans.filter(plan=>plan.week===selectedWeekStart&&(role!=='User'||plan.owner===userName));
  const plannedMeetings=visibleWeekPlans.reduce((sum,plan)=>sum+plan.meetings,0);
  const nextWeekStart=keyFromDate(new Date(dateFromKey(selectedWeekStart).getTime()+7*86400000));
  const meetingsThisWeek=scheduleActivities.filter(activity=>activity.type.startsWith('Meeting')&&activity.status!=='Cancelled'&&activity.date>=selectedWeekStart&&activity.date<nextWeekStart).length;
  return <div className="meetings-page"><PageTitle title="Meetings" sub="Shared calendar for recruitment and technology solution conversations." action={<div className="flex flex-wrap gap-2"><button className="btn-ghost" onClick={exportMeetings}>Export CSV</button><Link className="btn" to="/activities?type=Meeting%20(formal)">+ Log a formal meeting</Link></div>} />
    <div className="meeting-summary"><div><span>Scheduled</span><b>{upcoming.length}</b><small>Upcoming conversations</small></div><div><span>Completed</span><b>{past.length}</b><small>Meeting history</small></div><div><span>Meeting levels</span><b>{new Set(meetings.map(meeting => meeting.meetingLevel).filter(Boolean)).size}</b><small>L1 through L3</small></div></div>
    <section className="meeting-calendar team-calendar">
      <div className="meeting-calendar-head">
        <div><div className="import-eyebrow">CLIENT SCHEDULE</div><h2>{dateHeading}</h2><p className="mt-1 text-xs text-muted">{eventCount(selectedDate)} items on {dateFromKey(selectedDate).toLocaleDateString('en-IN',{day:'numeric',month:'short'})}</p></div>
        <div className="team-calendar-toolbar">
          <div className="team-calendar-views" role="group" aria-label="Calendar view">{(['Day','Week','Month'] as const).map(item=><button type="button" key={item} className={view===item?'is-active':''} aria-pressed={view===item} onClick={()=>setView(item)}>{item}</button>)}</div>
          <button className="icon-button" aria-label={`Previous ${view.toLowerCase()}`} onClick={()=>moveCalendar(-1)}><ChevronLeft size={17}/></button><button className="btn-ghost" onClick={goToday}>Today</button><button className="icon-button" aria-label={`Next ${view.toLowerCase()}`} onClick={()=>moveCalendar(1)}><ChevronRight size={17}/></button>
          <Link className="btn" to={`/activities?type=Meeting%20(formal)&date=${selectedDate}`}><Plus size={15}/> New event</Link>
        </div>
      </div>
      <div className="team-weekly-plan-link"><div><div className="import-eyebrow">WEEKLY PLAN CONNECTION</div><b>{visibleWeekPlans.length?`${plannedMeetings} meeting goal${plannedMeetings===1?'':'s'} this week`:'No weekly plan saved for this week'}</b><span>{meetingsThisWeek} meeting{meetingsThisWeek===1?'':'s'} recorded this week{visibleWeekPlans.length?' | Weekly target is a goal; add dated meetings to place them on specific days.':''}</span></div><Link to="/weekly-plan">Open weekly plan</Link></div>
      <div className={`team-calendar-grid ${view.toLowerCase()}-view`}>
        {view!=='Day'&&['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day=><div className="team-calendar-weekday" key={day}>{day}</div>)}
        {calendarDates.map(date=>{const key=keyFromDate(date);const dayActivities=eventsForDate(key);const dayTasks=tasksForDate(key);return <div key={key} className={`team-calendar-cell ${key===selectedDate?'is-selected':''} ${key===today?'is-today':''} ${view==='Month'&&date.getMonth()!==month.getMonth()?'outside-month':''}`}>
          <button type="button" className="team-calendar-date" onClick={()=>selectCalendarDate(date)}><span>{view==='Month'?date.getDate():date.toLocaleDateString('en-IN',{weekday:'short',day:'numeric',month:'short'})}</span>{key===today&&<small>Today</small>}</button>
          <div className="team-calendar-events">{dayActivities.slice(0,view==='Month'?3:20).map(compactEvent)}{dayTasks.slice(0,view==='Month'?2:20).map(compactTask)}{view==='Month'&&eventCount(key)>3&&<button className="team-calendar-more" type="button" onClick={()=>selectCalendarDate(date)}>View all {eventCount(key)}</button>}</div>
        </div>})}
      </div>
      <aside className="calendar-selected team-calendar-agenda">
        <div className="flex items-center justify-between gap-3"><div><div className="import-eyebrow">DAY AGENDA</div><b>{dateFromKey(selectedDate).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long'})}</b></div><span className="text-xs text-muted">{selectedActivities.length+selectedTasks.length} items</span></div>
        {agendaItems.sort((a,b)=>(a.activity?.time||'23:59').localeCompare(b.activity?.time||'23:59')).map(item=>item.activity?<button type="button" className="team-agenda-item" key={item.activity.id} onClick={()=>setSelectedEvent({activity:item.activity})}><span className="calendar-event-dot"/><span><b>{item.activity.time||'All day'} | {item.activity.summary||item.activity.type}</b><small>{item.activity.type}{item.activity.meetingLevel?` | ${item.activity.meetingLevel}`:''} | {item.activity.account||contacts.find(contact=>item.activity!.contactIds.includes(contact.id))?.account||'Client'}</small><small>{item.activity.contactIds.map(id=>contacts.find(contact=>contact.id===id)?.fullName).filter(Boolean).join(', ')||item.activity.attendees||'Attendees not recorded'} | {item.activity.assignedTo||item.activity.loggedBy}{item.activity.durationMinutes?` | ${item.activity.durationMinutes} min`:''}</small></span></button>:item.task?<button type="button" className="team-agenda-item" key={`task-${item.task.id}`} onClick={()=>setSelectedEvent({task:item.task})}><span className="calendar-event-dot is-task"/><span><b>Follow-up | {item.task.title}</b><small>{contacts.find(contact=>contact.id===item.task!.contactId)?.fullName||'Client'} | {item.task.owner} | {item.task.status}</small></span></button>:null)}
        {!selectedActivities.length&&!selectedTasks.length&&<div className="team-calendar-empty"><CalendarDays size={18}/><span>No items scheduled. <Link to={`/activities?type=Meeting%20(formal)&date=${selectedDate}`}>Add an event</Link></span></div>}
      </aside>
    </section>
    {selectedEvent&&<div className="modal-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setSelectedEvent(null)}}><section className="modal-card team-event-modal" role="dialog" aria-modal="true" aria-labelledby="event-detail-title"><div className="modal-heading"><div><div className="import-eyebrow">CALENDAR ITEM</div><h2 id="event-detail-title">{selectedEvent.activity?.summary||selectedEvent.task?.title||selectedEvent.activity?.type||'Event details'}</h2></div><button className="icon-button" aria-label="Close event details" onClick={()=>setSelectedEvent(null)}>×</button></div>{selectedEvent.activity?<div className="team-event-details"><p><Clock3 size={16}/>{dateFromKey(selectedEvent.activity.date).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'})} · {selectedEvent.activity.time||'Time not set'}{selectedEvent.activity.durationMinutes?` · ${selectedEvent.activity.durationMinutes} min`:''}</p><p><CalendarDays size={16}/>{selectedEvent.activity.type}{selectedEvent.activity.meetingLevel?` · ${selectedEvent.activity.meetingLevel}`:''} · {selectedEvent.activity.status||'Completed'}</p><p><Users size={16}/>{selectedEvent.activity.attendees||selectedEvent.activity.contactIds.map(id=>contacts.find(contact=>contact.id===id)?.fullName).filter(Boolean).join(', ')||'Attendees not recorded'}</p><p><b>Company:</b> {selectedEvent.activity.account||contacts.find(contact=>selectedEvent.activity!.contactIds.includes(contact.id))?.account||'Not recorded'}</p><p><b>Organizer:</b> {selectedEvent.activity.assignedTo||selectedEvent.activity.loggedBy}</p><p><b>Notes:</b> {selectedEvent.activity.summary||'No notes added.'}</p>{selectedEvent.activity.nextAction&&<p><b>Next step:</b> {selectedEvent.activity.nextAction}{selectedEvent.activity.nextActionDue?` · due ${selectedEvent.activity.nextActionDue}`:''}</p>}<div className="flex justify-end"><Link className="btn" to={`/activities?edit=${encodeURIComponent(selectedEvent.activity.id)}`}>Open / edit event</Link></div></div>:selectedEvent.task&&<div className="team-event-details"><p><Clock3 size={16}/>{dateFromKey(selectedEvent.task.dueDate).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'})} · Follow-up</p><p><Users size={16}/>{contacts.find(contact=>contact.id===selectedEvent.task!.contactId)?.fullName||'Client'} · Owner: {selectedEvent.task.owner}</p><p><b>Status:</b> {selectedEvent.task.status}</p><p><b>Next step:</b> {selectedEvent.task.title}</p><div className="flex justify-end"><Link className="btn" to="/activities?view=follow-ups">Open follow-ups</Link></div></div>}</section></div>}
    <section className="meeting-section"><div className="meeting-section-heading"><div><div className="import-eyebrow">NEXT ON THE CALENDAR</div><h2>Upcoming meetings</h2></div><span>{upcoming.length} scheduled</span></div>{upcoming.length ? <div className="meeting-cards">{upcoming.map(meeting => render(meeting, true))}</div> : <div className="meeting-empty"><CalendarDays size={18} /><span><b>No upcoming meetings</b><small>Log a future meeting to see it here.</small></span></div>}</section>
    <section className="meeting-section past-meetings"><div className="meeting-section-heading"><div><div className="import-eyebrow">RECENT CONVERSATIONS</div><h2>Past meetings</h2></div><span>{past.length} recorded</span></div>{past.length ? <div className="meeting-cards">{past.map(meeting => render(meeting, false))}</div> : <div className="meeting-empty"><CalendarDays size={18} /><span><b>No past meetings recorded</b><small>Completed meetings will appear here.</small></span></div>}</section>
  </div>;
}
