import React from 'react';

interface ContainerProps {
  children: React.ReactNode;
  narrow?: boolean;
  className?: string;
}

export const Container: React.FC<ContainerProps> = ({ children, narrow = false, className = '' }) => {
  return (
    <div
      className={`mx-auto w-full px-4 sm:px-6 lg:px-8 ${
        narrow ? 'max-w-[880px]' : 'max-w-[1280px]'
      } ${className}`}
    >
      {children}
    </div>
  );
};
