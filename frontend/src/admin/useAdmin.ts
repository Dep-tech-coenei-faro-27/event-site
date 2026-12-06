import { useContext } from 'react';
import { AdminContext, type AdminContextValue } from './adminContextValue';

export function useAdmin(): AdminContextValue {
  const value = useContext(AdminContext);
  if (!value) throw new Error('useAdmin só pode ser usado dentro do AdminProvider');
  return value;
}
