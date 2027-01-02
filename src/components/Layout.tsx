import React, { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { LayoutDashboard, Users, Package, ShoppingCart, Target, CalendarCheck, MessageCircle, BarChart3, Megaphone, Menu, X, Eye, LogOut, FileText, Wrench, CreditCard, Wallet } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { UserProfile } from '../types';

interface NavItem {
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

// Agrupamento por fluxo de trabalho: vender, relacionar, analisar.
const navGroups: NavGroup[] = [
  {
    title: 'Comercial',
    items: [
      { to: '/', icon: LayoutDashboard, label: 'Dashboard' },
      { to: '/clientes', icon: Users, label: 'Clientes' },
      { to: '/vendas', icon: ShoppingCart, label: 'Vendas' },
      { to: '/leads', icon: Target, label: 'Leads & Orçamentos' },
      { to: '/produtos', icon: Package, label: 'Produtos' },
    ],
  },
  {
    title: 'Ótica',
    items: [
      { to: '/os', icon: Wrench, label: 'Ordens de serviço' },
      { to: '/receitas', icon: FileText, label: 'Receitas' },
      { to: '/crediario', icon: CreditCard, label: 'Crediário' },
      { to: '/caixa', icon: Wallet, label: 'Caixa' },
    ],
  },
  {
    title: 'Relacionamento',
    items: [
      { to: '/followups', icon: CalendarCheck, label: 'Pós-venda' },
      { to: '/mensagens', icon: MessageCircle, label: 'Mensagens' },
      { to: '/marketing', icon: Megaphone, label: 'Marketing' },
    ],
  },
  {
    title: 'Gestão',
    items: [{ to: '/relatorios', icon: BarChart3, label: 'Relatórios' }],
  },
];

const allItems = navGroups.flatMap(g => g.items);

interface LayoutProps {
  onLogout?: () => void;
  user?: UserProfile | null;
}

export default function Layout({ onLogout, user }: LayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { toast, dataStatus } = useApp();
  const { can } = useAuth();
  const groups = can('prescriptions')
    ? navGroups
    : navGroups.map(g => ({ ...g, items: g.items.filter(i => i.to !== '/receitas') }));
  const location = useLocation();

  const currentItem =
    allItems.find(item => (item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to))) ??
    (location.pathname.startsWith('/clientes/') ? allItems.find(i => i.to === '/clientes') : undefined);

  return (
    <div className="min-h-screen flex bg-gray-50">
      {/* Overlay do menu em telas pequenas */}
      {sidebarOpen && (
        <div className="modal-backdrop fixed inset-0 bg-gray-900/50 z-40 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Sidebar */}
      <aside
        className={`drawer fixed lg:sticky lg:top-0 lg:h-screen inset-y-0 left-0 z-50 w-64 flex flex-col bg-[#0b1530] text-slate-300 transform ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="flex items-center gap-3 px-5 h-16 border-b border-white/5">
          <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center shadow-md">
            <Eye className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white leading-tight truncate">Ateliê da Ótica</p>
            <p className="text-[11px] text-slate-400 leading-tight">Gestão comercial</p>
          </div>
          <button className="ml-auto lg:hidden p-1 text-slate-400 hover:text-white" onClick={() => setSidebarOpen(false)} aria-label="Fechar menu">
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {groups.map(group => (
            <div key={group.title}>
              <p className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{group.title}</p>
              <div className="space-y-0.5">
                {group.items.map(item => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setSidebarOpen(false)}
                    className={({ isActive }) =>
                      `relative flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                        isActive ? 'bg-white/10 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-blue-400" />}
                        <item.icon className="w-[18px] h-[18px] shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </>
                    )}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="px-4 py-4 border-t border-white/5">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className={`w-1.5 h-1.5 rounded-full ${dataStatus === 'demo' ? 'bg-emerald-400' : 'bg-blue-400'}`} />
            {dataStatus === 'demo' ? 'Modo demonstração — dados locais' : 'Modo servidor — dados da organização'}
          </div>
        </div>
      </aside>

      {/* Conteúdo principal */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white/90 backdrop-blur border-b border-gray-200 h-16 px-4 md:px-8 flex items-center gap-3 sticky top-0 z-30">
          <button className="lg:hidden p-1.5 -ml-1.5 rounded-lg text-gray-600 hover:bg-gray-100" onClick={() => setSidebarOpen(true)} aria-label="Abrir menu">
            <Menu className="w-5 h-5" />
          </button>
          <nav className="hidden sm:flex items-center gap-2 text-sm min-w-0" aria-label="Localização">
            <span className="text-gray-400">Ótica 360</span>
            <span className="text-gray-300">/</span>
            <span className="font-medium text-gray-800 truncate">{currentItem?.label ?? 'Módulo'}</span>
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden sm:inline text-sm font-medium text-gray-700">{user?.name || 'Administrador'}</span>
            <div className="w-9 h-9 rounded-full bg-blue-50 ring-1 ring-blue-100 flex items-center justify-center text-blue-700 font-semibold text-sm">
              {(user?.name || 'A').charAt(0).toUpperCase()}
            </div>
            {onLogout && (
              <button onClick={onLogout} className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg" title="Sair" aria-label="Sair">
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 py-6 md:px-8 md:py-8 overflow-auto">
          {/* A chave por rota reinicia a entrada da página a cada navegação */}
          <div key={location.pathname} className="page-enter mx-auto max-w-7xl">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 bg-gray-900 text-white text-sm px-4 py-3 rounded-lg shadow-xl z-[100] animate-fade-in">
          {toast}
        </div>
      )}
    </div>
  );
}
