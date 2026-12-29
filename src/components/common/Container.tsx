import React from 'react';

interface ContainerProps {
  children: React.ReactNode;
  narrow?: boolean;
  className?: string;
}

export const Container: React.FC<ContainerProps> = ({ children, narrow = false, className = '' }) => {
  return (
    <div
      className={`mx-auto w-full px-5 sm:px-8 lg:px-12 ${
        narrow ? 'max-w-[880px]' : 'max-w-[1360px]'
      } ${className}`}
    >
      {children}
    </div>
  );
};
