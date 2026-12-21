import React, { useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export const ValidationMessage: React.FC<{ id?: string; message?: string }> = ({ id, message }) => {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="mt-1.5 text-xs font-medium text-[#8C2323]">
      {message}
    </p>
  );
};

interface FormFieldProps {
  label: string;
  htmlFor: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}

export const FormField: React.FC<FormFieldProps> = ({
  label,
  htmlFor,
  required = false,
  hint,
  error,
  children,
}) => (
  <div>
    <label htmlFor={htmlFor} className="block text-xs font-medium text-ink mb-1.5">
      {label}
      {required && <span className="ml-0.5 text-[#8C2323]">*</span>}
    </label>
    {children}
    {hint && !error && <p className="mt-1.5 text-xs text-slate">{hint}</p>}
    <ValidationMessage message={error} />
  </div>
);

interface BaseInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  hint?: string;
}

const inputBaseClass =
  'w-full h-10 rounded-[4px] border bg-white px-3 text-sm text-ink placeholder:text-slate/65 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:bg-ivory disabled:text-slate';

export const TextInput: React.FC<BaseInputProps> = ({
  label,
  error,
  hint,
  id,
  required,
  className = '',
  ...props
}) => {
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  return (
    <FormField label={label} htmlFor={fieldId} required={required} hint={hint} error={error}>
      <input
        id={fieldId}
        required={required}
        aria-invalid={Boolean(error)}
        className={`${inputBaseClass} ${
          error ? 'border-[#8C2323]' : 'border-neutral-border hover:border-slate/50'
        } ${className}`}
        {...props}
      />
    </FormField>
  );
};

export const PasswordInput: React.FC<Omit<BaseInputProps, 'type'>> = ({
  label,
  error,
  hint,
  id,
  required,
  className = '',
  ...props
}) => {
  const [visible, setVisible] = useState(false);
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  return (
    <FormField label={label} htmlFor={fieldId} required={required} hint={hint} error={error}>
      <div className="relative">
        <input
          id={fieldId}
          type={visible ? 'text' : 'password'}
          required={required}
          aria-invalid={Boolean(error)}
          className={`${inputBaseClass} pr-10 ${
            error ? 'border-[#8C2323]' : 'border-neutral-border hover:border-slate/50'
          } ${className}`}
          {...props}
        />
        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate hover:text-ink cursor-pointer"
        >
          {visible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>
    </FormField>
  );
};

interface TextAreaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  error?: string;
  hint?: string;
}

export const TextAreaInput: React.FC<TextAreaProps> = ({
  label,
  error,
  hint,
  id,
  required,
  className = '',
  ...props
}) => {
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  return (
    <FormField label={label} htmlFor={fieldId} required={required} hint={hint} error={error}>
      <textarea
        id={fieldId}
        required={required}
        aria-invalid={Boolean(error)}
        className={`w-full min-h-[112px] rounded-[4px] border bg-white px-3 py-2.5 text-sm text-ink placeholder:text-slate/65 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass ${
          error ? 'border-[#8C2323]' : 'border-neutral-border hover:border-slate/50'
        } ${className}`}
        {...props}
      />
    </FormField>
  );
};

interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  options: { value: string; label: string }[];
  error?: string;
  placeholder?: string;
}

export const Select: React.FC<SelectProps> = ({
  label,
  options,
  error,
  placeholder,
  id,
  required,
  className = '',
  ...props
}) => {
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  return (
    <FormField label={label} htmlFor={fieldId} required={required} error={error}>
      <select
        id={fieldId}
        required={required}
        aria-invalid={Boolean(error)}
        className={`${inputBaseClass} ${
          error ? 'border-[#8C2323]' : 'border-neutral-border hover:border-slate/50'
        } ${className}`}
        {...props}
      >
        {placeholder && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </FormField>
  );
};

interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: string;
  error?: string;
}

export const Checkbox: React.FC<CheckboxProps> = ({ label, error, id, ...props }) => {
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  return (
    <div>
      <label htmlFor={fieldId} className="inline-flex items-start gap-2.5 text-sm text-ink cursor-pointer">
        <input
          id={fieldId}
          type="checkbox"
          className="mt-0.5 h-4 w-4 rounded-[3px] border border-neutral-border accent-ink cursor-pointer"
          {...props}
        />
        <span className="leading-snug">{label}</span>
      </label>
      <ValidationMessage message={error} />
    </div>
  );
};
