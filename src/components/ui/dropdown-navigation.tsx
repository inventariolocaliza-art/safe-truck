import { useState, type ElementType } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown } from 'lucide-react';

export type DropdownNavItem = {
  id: number;
  label: string;
  /** Rota direta (item sem submenu). */
  to?: string;
  subMenus?: {
    title: string;
    items: { label: string; description: string; icon: ElementType; to: string }[];
  }[];
};

const isRouteActive = (pathname: string, to: string) =>
  to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`);

/** Menu horizontal com fundo animado no hover e painéis suspensos (mega menu). */
export function DropdownNavigation({ navItems }: { navItems: DropdownNavItem[] }) {
  const { pathname } = useLocation();
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);

  return (
    <nav aria-label="Menu principal">
      <ul className="relative flex items-center">
        {navItems.map((navItem) => {
          const active = navItem.to
            ? isRouteActive(pathname, navItem.to)
            : navItem.subMenus?.some((s) => s.items.some((i) => isRouteActive(pathname, i.to)));
          const open = openMenu === navItem.label;
          const triggerClass = `relative flex items-center gap-1 rounded-full px-4 py-1.5 text-sm font-medium transition-colors duration-300 ${
            active
              ? 'text-brand-700 dark:text-white'
              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
          }`;
          const highlight = (hovered === navItem.id || open) && (
            <motion.span
              layoutId="nav-hover-bg"
              className="absolute inset-0 -z-10 rounded-full bg-brand-600/10 dark:bg-white/10"
            />
          );

          return (
            <li
              key={navItem.label}
              className="relative isolate"
              onMouseEnter={() => {
                setHovered(navItem.id);
                if (navItem.subMenus) setOpenMenu(navItem.label);
              }}
              onMouseLeave={() => {
                setHovered(null);
                setOpenMenu(null);
              }}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpenMenu(null);
              }}
              onKeyDown={(e) => e.key === 'Escape' && setOpenMenu(null)}
            >
              {navItem.to ? (
                <NavLink to={navItem.to} end={navItem.to === '/'} className={triggerClass}>
                  <span>{navItem.label}</span>
                  {highlight}
                  {active && <span className="absolute inset-x-4 -bottom-[13px] h-0.5 rounded-full bg-brand-600 dark:bg-cyan-400" />}
                </NavLink>
              ) : (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-haspopup="true"
                  onClick={() => setOpenMenu(open ? null : navItem.label)}
                  className={triggerClass}
                >
                  <span>{navItem.label}</span>
                  <ChevronDown
                    className={`h-4 w-4 transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
                  />
                  {highlight}
                  {active && <span className="absolute inset-x-4 -bottom-[13px] h-0.5 rounded-full bg-brand-600 dark:bg-cyan-400" />}
                </button>
              )}

              <AnimatePresence>
                {open && navItem.subMenus && (
                  <div className="absolute left-0 top-full z-40 pt-3">
                    <motion.div
                      layoutId="nav-menu"
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.2 }}
                      className="w-max rounded-2xl border border-slate-200 bg-white p-5 shadow-xl shadow-slate-900/10 dark:border-slate-800 dark:bg-slate-900 dark:shadow-black/40"
                    >
                      <div className="flex shrink-0 gap-9 overflow-hidden">
                        {navItem.subMenus.map((sub) => (
                          <motion.div layout key={sub.title}>
                            <h3 className="mb-4 text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                              {sub.title}
                            </h3>
                            <ul className="space-y-5">
                              {sub.items.map((item) => {
                                const Icon = item.icon;
                                const itemActive = isRouteActive(pathname, item.to);
                                return (
                                  <li key={item.to}>
                                    <NavLink
                                      to={item.to}
                                      onClick={() => {
                                        setOpenMenu(null);
                                        setHovered(null);
                                      }}
                                      className="group flex items-start gap-3"
                                    >
                                      <span
                                        className={`flex size-9 shrink-0 items-center justify-center rounded-lg border transition-colors duration-300 ${
                                          itemActive
                                            ? 'border-brand-600 bg-brand-600 text-white'
                                            : 'border-slate-200 text-slate-700 group-hover:border-brand-600 group-hover:bg-brand-600 group-hover:text-white dark:border-slate-700 dark:text-slate-200'
                                        }`}
                                      >
                                        <Icon className="h-5 w-5 flex-none" />
                                      </span>
                                      <span className="w-max leading-5">
                                        <span className="block text-sm font-medium text-slate-900 dark:text-white">
                                          {item.label}
                                        </span>
                                        <span className="block text-xs text-slate-500 transition-colors duration-300 group-hover:text-slate-800 dark:text-slate-400 dark:group-hover:text-slate-200">
                                          {item.description}
                                        </span>
                                      </span>
                                    </NavLink>
                                  </li>
                                );
                              })}
                            </ul>
                          </motion.div>
                        ))}
                      </div>
                    </motion.div>
                  </div>
                )}
              </AnimatePresence>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
