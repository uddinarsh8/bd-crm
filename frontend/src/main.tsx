import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route,Navigate,useLocation} from 'react-router-dom';
import './index.css';
import {AppProvider,useApp} from './store/AppContext';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import MarketingDashboard from './pages/MarketingDashboard';
import Contacts from './pages/Contacts';
import ContactDetail from './pages/ContactDetail';
import Activities from './pages/Activities';
import {Pipeline} from './pages/SimplePages';
import Admin from './pages/AdminPage';
import Requirements from './pages/RequirementsPage';
import FollowUps from './pages/FollowUpsPage';
import Audit from './pages/AuditPage';
import Accounts from './pages/AccountsPage';
import Reports from './pages/ReportsPage';
import ImportPage from './pages/ImportPage';
import Meetings from './pages/MeetingsPage';
import ClientsWorkspace from './pages/ClientsWorkspace';
import CandidatesWorkspace from './pages/CandidatesWorkspace';
import CandidatePortfolioPage from './pages/CandidatePortfolioPage';
import GrowthWorkspace from './pages/GrowthWorkspace';
function AuthenticatedLayout(){const {apiMode,role}=useApp();const location=useLocation();const signedIn=apiMode?Boolean(sessionStorage.getItem('bdcrm-api-token')):sessionStorage.getItem('bdcrm-demo-session')==='true';if(!signedIn)return <Navigate to='/login' replace/>;if(role==='Marketing'&&!['/','/marketing'].includes(location.pathname))return <Navigate to='/marketing' replace/>;if(location.pathname==='/marketing'&&!['Administrator','BD Lead','Marketing','Leader'].includes(role))return <Navigate to='/marketing?view=outreach' replace/>;return <Layout/>;}
function HomePage(){const {role}=useApp();return role==='Marketing'?<MarketingDashboard/>:<Dashboard/>;}
createRoot(document.getElementById('root')!).render(<React.StrictMode><AppProvider><BrowserRouter><Routes><Route path='/login' element={<Login/>}/><Route element={<AuthenticatedLayout/>}><Route index element={<HomePage/>}/><Route path='dashboard' element={<Navigate to='/' replace/>}/><Route path='clients' element={<ClientsWorkspace/>}/><Route path='candidates' element={<CandidatesWorkspace/>}/><Route path='candidates/:candidateId' element={<CandidatePortfolioPage/>}/><Route path='accounts' element={<Navigate to='/clients?view=accounts' replace/>}/><Route path='contacts' element={<Navigate to='/clients?view=stakeholders' replace/>}/><Route path='contacts/:id' element={<ContactDetail/>}/><Route path='activities' element={<Activities/>}/><Route path='follow-ups' element={<FollowUps/>}/><Route path='meetings' element={<Meetings/>}/><Route path='requirements' element={<Navigate to='/clients?view=requirements' replace/>}/><Route path='pipeline' element={<Navigate to='/clients?view=pipeline' replace/>}/><Route path='deals' element={<Navigate to='/clients?flow=solutions&view=deals' replace/>}/><Route path='marketing' element={<GrowthWorkspace/>}/><Route path='weekly-plan' element={<Navigate to='/marketing?view=weekly-plan' replace/>}/><Route path='outreach' element={<Navigate to='/marketing?view=outreach' replace/>}/><Route path='ai-delivery' element={<Navigate to='/marketing?view=ai-delivery' replace/>}/><Route path='reports' element={<Reports/>}/><Route path='import' element={<Navigate to='/clients?view=import' replace/>}/><Route path='audit' element={<Audit/>}/><Route path='admin' element={<Admin/>}/><Route path='*' element={<Navigate to='/'/>}/></Route></Routes></BrowserRouter></AppProvider></React.StrictMode>);
