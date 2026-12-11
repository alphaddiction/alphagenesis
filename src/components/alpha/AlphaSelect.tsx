'use client';

import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check } from 'lucide-react';

export interface AlphaSelectOption {
  value: string;
  label: string;
}

interface AlphaSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: AlphaSelectOption[];
  placeholder?: string;
  className?: string;
  triggerClassName?: string;
}

export function AlphaSelect({
  value,
  onChange,
  options,
  placeholder = 'Seleccionar...',
  className = '',
  triggerClassName = ''
}: AlphaSelectProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selected = options.find((opt) => opt.value === value);

  useEffect(() => {
    if (!open) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 bg-[#060710]/90 border rounded-xl px-3 py-2 text-xs text-white font-mono transition-all duration-200 ${
          open
            ? 'border-purple-500/60 shadow-[0_0_12px_rgba(168,85,247,0.2)]'
            : 'border-white/10 hover:border-purple-500/35 hover:bg-white/[0.03]'
        } ${triggerClassName}`}
      >
        <span className={`truncate ${selected ? 'text-white' : 'text-gray-500'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-purple-400 flex-shrink-0 transition-transform duration-200 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div className="absolute left-0 right-0 mt-1.5 z-50 bg-[#080914]/95 backdrop-blur-xl border border-purple-500/30 rounded-xl shadow-[0_14px_38px_rgba(0,0,0,0.85),0_0_20px_rgba(139,92,246,0.18)] py-1.5 max-h-56 overflow-y-auto">
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs font-mono transition-all ${
                  isSelected
                    ? 'bg-gradient-to-r from-blue-600/20 to-purple-600/25 text-purple-200 border-l-2 border-purple-400'
                    : 'text-gray-300 hover:bg-white/[0.05] hover:text-white'
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {isSelected && <Check className="w-3.5 h-3.5 text-purple-400 flex-shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
