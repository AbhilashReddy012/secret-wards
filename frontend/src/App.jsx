import React from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { DashboardProvider } from './context/DashboardContext';
import DashboardLayout from './layouts/DashboardLayout';
import LandingPage from './pages/LandingPage';
import DashboardPage from './pages/DashboardPage';
import AnalyticsPage from './pages/AnalyticsPage';
import PipelinePage from './pages/PipelinePage';
import LinkagePage from './pages/LinkagePage';
import KAnonymityPage from './pages/KAnonymityPage';
import FhirPage from './pages/FhirPage';
import ImportViewerPage from './pages/ImportViewerPage';
import TechExplainerPage from './pages/TechExplainerPage';
import BenchmarkMonitorPage from './pages/BenchmarkMonitorPage';
import ExecutionControlPage from './pages/ExecutionControlPage';

function AnimatedRoutes() {
  const location = useLocation();

  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={location.pathname}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6 }}
        transition={{ duration: 0.18, ease: 'easeOut' }}
      >
        <Routes location={location}>
          <Route path="/" element={<LandingPage />} />
          <Route path="/control" element={<ExecutionControlPage />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/pipeline" element={<PipelinePage />} />
          <Route path="/linkage" element={<LinkagePage />} />
          <Route path="/k-anonymity" element={<KAnonymityPage />} />
          <Route path="/fhir" element={<FhirPage />} />
          <Route path="/import" element={<ImportViewerPage />} />
          <Route path="/technologies" element={<TechExplainerPage />} />
          <Route path="/benchmark" element={<BenchmarkMonitorPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <DashboardProvider>
        <HashRouter>
          <DashboardLayout>
            <AnimatedRoutes />
          </DashboardLayout>
        </HashRouter>
      </DashboardProvider>
    </MotionConfig>
  );
}
