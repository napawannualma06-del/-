/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazy, Suspense, useEffect } from 'react';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useStore } from './store/useStore';
import { Login } from './components/Login';
import { Queue } from './components/Queue';
import { Layout } from './components/Layout';
import { ErrorBoundary } from './components/ErrorBoundary';

const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const AgentManagement = lazy(() =>
  import('./components/AgentManagement').then((m) => ({ default: m.AgentManagement }))
);
const HRPage = lazy(() =>
  import('./components/HRPage').then((m) => ({ default: m.HRPage }))
);
const MyProfilePage = lazy(() =>
  import('./components/MyProfilePage').then((m) => ({ default: m.MyProfilePage }))
);
const RoleManagementPage = lazy(() =>
  import('./components/RoleManagementPage').then((m) => ({ default: m.RoleManagementPage }))
);

function RouteLoadingFallback() {
  return (
    <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400">
      <div className="animate-spin rounded-full h-8 w-8 border-2 border-indigo-600 border-t-transparent" />
      <span className="text-sm font-medium">กำลังโหลด...</span>
    </div>
  );
}

export default function App() {
  const { initAuth, user, loading } = useStore();

  useEffect(() => {
    initAuth();
  }, [initAuth]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-slate-950">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600"></div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <HashRouter>
        <Routes>
          <Route path="/login" element={!user ? <Login /> : <Navigate to="/" />} />
          
          <Route element={user ? <Layout /> : <Navigate to="/login" />}>
            <Route path="/" element={<Queue />} />
            <Route
              path="/agents"
              element={
                <Suspense fallback={<RouteLoadingFallback />}>
                  <AgentManagement />
                </Suspense>
              }
            />
            <Route
              path="/admin"
              element={
                <Suspense fallback={<RouteLoadingFallback />}>
                  <AdminDashboard />
                </Suspense>
              }
            />
            <Route
              path="/hr"
              element={
                <Suspense fallback={<RouteLoadingFallback />}>
                  <HRPage />
                </Suspense>
              }
            />
            <Route
              path="/me"
              element={
                <Suspense fallback={<RouteLoadingFallback />}>
                  <MyProfilePage />
                </Suspense>
              }
            />
            <Route
              path="/roles"
              element={
                <Suspense fallback={<RouteLoadingFallback />}>
                  <RoleManagementPage />
                </Suspense>
              }
            />
          </Route>
        </Routes>
      </HashRouter>
    </ErrorBoundary>
  );
}
