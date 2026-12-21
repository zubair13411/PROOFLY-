import React from 'react';
import { AuthProvider } from './AuthContext';
import { WorkspaceProvider } from './WorkspaceContext';

export const WorkspaceProviders: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <AuthProvider>
    <WorkspaceProvider>{children}</WorkspaceProvider>
  </AuthProvider>
);

export default WorkspaceProviders;
