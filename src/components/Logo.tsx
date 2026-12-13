import React from 'react';

interface LogoProps {
  className?: string;
  size?: number;
  /** "mau" (mặc định) hoặc màu một sắc, ví dụ "#fff" cho nền tối */
  mono?: string;
}

// Nhận diện v2: chữ thập chia chéo hai màu, khe chéo giữa hai nửa.
// Từ 48 px trở lên có hai mũi tên chuyển ngữ; nhỏ hơn chỉ giữ khe chéo (rộng hơn) cho rõ.
const CROSS = "M35 15C35 12.24 37.24 10 40 10H60C62.76 10 65 12.24 65 15V35H85C87.76 35 90 37.24 90 40V60C90 62.76 87.76 65 85 65H65V85C65 87.76 62.76 90 60 90H40C37.24 90 35 87.76 35 85V65H15C12.24 65 10 62.76 10 60V40C10 37.24 12.24 35 15 35H35V15Z";

export const Logo: React.FC<LogoProps> = ({ className = "", size = 32, mono }) => {
  const id = `mt-${React.useId().replace(/:/g, '')}`;
  const small = size < 48;
  return (
    <div className={`relative flex items-center justify-center ${className}`} style={{ width: size, height: size }}>
      <svg viewBox={small ? "7 7 86 86" : "0 0 100 100"} fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-full" aria-hidden="true">
        <defs>
          <clipPath id={`${id}c`}><path d={CROSS} /></clipPath>
          <mask id={`${id}m`} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
            <rect width="100" height="100" fill="#fff" />
            <path d="M-10 110L110 -10" stroke="#000" strokeWidth={small ? 11 : 6} />
            {!small && <path transform="rotate(-45 50 50)" d="M30 45V39H56V30L71 45Z M70 55V61H44V70L29 55Z" fill="#000" />}
          </mask>
        </defs>
        <g clipPath={`url(#${id}c)`} mask={`url(#${id}m)`}>
          {mono ? <path d="M0 0H100V100H0Z" fill={mono} /> : <>
            <path d="M0 0H100L0 100Z" fill="#2642a8" />
            <path d="M100 0V100H0Z" fill="#1a9ad6" />
          </>}
        </g>
      </svg>
    </div>
  );
};

export const LogoWithText: React.FC<{ className?: string; onClick?: () => void }> = ({ className = "", onClick }) => {
  return (
    <div
      onClick={onClick}
      className={`flex items-center gap-2 sm:gap-2.5 shrink-0 min-w-0 ${onClick ? 'cursor-pointer hover:opacity-85 transition-opacity' : ''} ${className}`}
      title={onClick ? "Về trang chủ" : undefined}
    >
      <Logo size={30} className="shrink-0 sm:!w-[34px] sm:!h-[34px]" />
      {/* v11.19: chữ logo một màu, khẩu hiệu tiếng Việt (nhận diện v2) */}
      <div className="flex flex-col justify-center min-w-0">
        <span className="font-display font-semibold text-lg sm:text-xl text-slate-800 tracking-tight leading-tight whitespace-nowrap">
          MedTran
        </span>
        <span className="hidden sm:block text-[10px] font-medium text-slate-500 leading-none whitespace-nowrap">
          Dịch y văn Anh – Việt
        </span>
      </div>
    </div>
  );
};
