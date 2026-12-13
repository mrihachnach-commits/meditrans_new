import React from 'react';

interface LogoProps {
  className?: string;
  size?: number;
  /** để trống = logo màu; truyền một màu (ví dụ "#fff") để có bản một màu */
  mono?: string;
}

// Logo đã chốt (bộ nhận diện MedTran, 12/2026): chữ thập bo góc chia chéo
// xanh coban #2642a8 / xanh da trời #1a9ad6, khe chéo mảnh, hai mũi tên chuyển ngữ màu trắng.
// Hình học giống hệt docs/nhan-dien/01-logo/svg/bieu-tuong-mau.svg và public/favicon.svg.
const CROSS = "M35 15C35 12.2386 37.2386 10 40 10H60C62.7614 10 65 12.2386 65 15V35H85C87.7614 35 90 37.2386 90 40V60C90 62.7614 87.7614 65 85 65H65V85C65 87.7614 62.7614 90 60 90H40C37.2386 90 35 87.7614 35 85V65H15C12.2386 65 10 62.7614 10 60V40C10 37.2386 12.2386 35 15 35H35V15Z";
const ARROWS = "M30 45V39H56V30L71 45Z M70 55V61H44V70L29 55Z";

export const Logo: React.FC<LogoProps> = ({ className = "", size = 32, mono }) => {
  const id = `mt-${React.useId().replace(/:/g, '')}`;
  return (
    <div className={`relative flex items-center justify-center ${className}`} style={{ width: size, height: size }}>
      {/* khung 7..93 giống favicon: bỏ lề trống để logo nhỏ vẫn đủ to */}
      <svg viewBox="7 7 86 86" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-full" aria-hidden="true">
        <defs>
          <clipPath id={`${id}c`}><path d={CROSS} /></clipPath>
          {mono && (
            <mask id={`${id}m`} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
              <rect width="100" height="100" fill="#fff" />
              <path d="M-10 110L110 -10" stroke="#000" strokeWidth={4.2} />
              <path transform="rotate(-45 50 50)" d={ARROWS} fill="#000" />
            </mask>
          )}
        </defs>
        {mono ? (
          <g clipPath={`url(#${id}c)`} mask={`url(#${id}m)`}><path d="M0 0H100V100H0Z" fill={mono} /></g>
        ) : (
          <>
            <g clipPath={`url(#${id}c)`}>
              <path d="M0 0H97L0 97Z" fill="#2642a8" />
              <path d="M100 3V100H3Z" fill="#1a9ad6" />
            </g>
            <path transform="rotate(-45 50 50)" d={ARROWS} fill="#fff" />
          </>
        )}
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
      {/* chữ logo hai màu: "Med" xanh đậm, "Tran" xanh coban; dòng phụ "Medical Translation" */}
      <div className="flex flex-col justify-center min-w-0">
        <span className="font-display font-semibold text-lg sm:text-xl tracking-tight leading-tight whitespace-nowrap">
          <span className="text-[#172033]">Med</span><span className="text-[#2642a8]">Tran</span>
        </span>
        <span className="hidden sm:block text-[10px] font-medium text-slate-500 leading-none whitespace-nowrap">
          Medical Translation
        </span>
      </div>
    </div>
  );
};
