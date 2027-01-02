import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppProvider } from './contexts/AppContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import Customers from './pages/Customers';
import CustomerDetail from './pages/CustomerDetail';
import Products from './pages/Products';
import Sales from './pages/Sales';
import Leads from './pages/Leads';
import FollowUps from './pages/FollowUps';
import Messages from './pages/Messages';
import Marketing from './pages/Marketing';
import Reports from './pages/Reports';
import Prescriptions from './pages/Prescriptions';
import ServiceOrders from './pages/ServiceOrders';
import Crediario from './pages/Crediario';
import Caixa from './pages/Caixa';
import LoginPage from './pages/Login';
import ForgotPasswordPage from './pages/ForgotPassword';
import ResetPasswordPage from './pages/ResetPassword';

function ProtectedRoutes() {
  const { user, status, signOut, can } = useAuth();

  if (status === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <p className="text-gray-500">Carregando sessão...</p>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  return (
    <Routes>
      <Route element={<Layout onLogout={signOut} user={user} />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/clientes" element={<Customers />} />
        <Route path="/clientes/:id" element={<CustomerDetail />} />
        <Route path="/produtos" element={<Products />} />
        <Route path="/vendas" element={<Sales />} />
        <Route path="/leads" element={<Leads />} />
        <Route path="/followups" element={<FollowUps />} />
        <Route path="/mensagens" element={<Messages />} />
        <Route path="/marketing" element={<Marketing />} />
        <Route path="/relatorios" element={<Reports />} />
        <Route path="/receitas" element={can('prescriptions') ? <Prescriptions /> : <Navigate to="/" replace />} />
        <Route path="/os" element={<ServiceOrders />} />
        <Route path="/crediario" element={<Crediario />} />
        <Route path="/caixa" element={<Caixa />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/recuperar-senha" element={<ForgotPasswordPage />} />
            <Route path="/redefinir-senha" element={<ResetPasswordPage />} />
            <Route path="/*" element={<ProtectedRoutes />} />
          </Routes>
        </BrowserRouter>
      </AppProvider>
    </AuthProvider>
  );
}
