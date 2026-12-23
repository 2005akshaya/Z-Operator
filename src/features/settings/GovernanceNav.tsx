import React from 'react';
import { NavLink } from 'react-router-dom';
import { useApp } from '../../app/appContext';
import { hasCapability, type CapabilityCode } from '../../shared/security/rbac';

interface GovTab {
  to: string;
  label: string;
  required?: CapabilityCode;
}

const GOV_TABS: GovTab[] = [
  { to: '/settings/team', label: 'Team & members', required: 'members.manage' },
  { to: '/settings/roles', label: 'Roles & permissions', required: 'members.manage' },
  { to: '/settings/security', label: 'Security & privacy' },
  { to: '/audit', label: 'Audit log', required: 'audit.read' },
  { to: '/settings/profile', label: 'Profile & session' },
];

export const GovernanceNav: React.FC = () => {
  const { capabilities } = useApp();
  const visible = GOV_TABS.filter((tab) => !tab.required || hasCapability(capabilities, tab.required));

  return (
    <nav aria-label="Governance and security sections" className="border-b border-[#D9E3E9] -mt-2 mb-6">
      <div className="flex flex-wrap items-center gap-1">
        {visible.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            className={({ isActive }) =>
              `px-3.5 py-2.5 text-[13px] font-medium border-b-2 transition-colors whitespace-nowrap ${
                isActive
                  ? 'border-[#007C76] text-[#00645F]'
                  : 'border-transparent text-[#526779] hover:text-[#14283C] hover:border-[#C7D6DF]'
              }`
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </div>
    </nav>
  );
};
