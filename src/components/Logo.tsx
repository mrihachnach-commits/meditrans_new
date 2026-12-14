import React from 'react';

interface LogoProps {
  className?: string;
  size?: number;
  /** true khi đặt trên nền tối hoặc ảnh: biểu tượng giữ nguyên màu, nằm trên ô trắng bo góc */
  onDark?: boolean;
}

// Nhận diện v3.1: biểu tượng CHỈ CÓ MỘT BỘ MÀU ở mọi nơi — coban + da trời, khe chéo hẹp, hai mũi tên trắng đặc.
// Nền tối không đổi màu biểu tượng mà đặt biểu tượng lên ô trắng bo góc.
// Mũi tên có ở mọi kích thước, kể cả 16 px.
const CROSS = "M35 15C35 12.24 37.24 10 40 10H60C62.76 10 65 12.24 65 15V35H85C87.76 35 90 37.24 90 40V60C90 62.76 87.76 65 85 65H65V85C65 87.76 62.76 90 60 90H40C37.24 90 35 87.76 35 85V65H15C12.24 65 10 62.76 10 60V40C10 37.24 12.24 35 15 35H35V15Z";
const ARROWS = "M30 45V39H56V30L71 45Z M70 55V61H44V70L29 55Z";

export const Logo: React.FC<LogoProps> = ({ className = "", size = 32, onDark = false }) => {
  const id = `mt-${React.useId().replace(/:/g, '')}`;
  const off = 3; // nửa bề rộng khe chéo
  const crop = !onDark && size < 48; // cỡ nhỏ: cắt sát chữ thập cho to hơn
  return (
    <div className={`relative flex items-center justify-center ${className}`} style={{ width: size, height: size }}>
      <svg viewBox={crop ? "7 7 86 86" : "0 0 100 100"} fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-full" aria-hidden="true">
        <defs><clipPath id={`${id}c`}><path d={CROSS} /></clipPath></defs>
        {onDark && <rect width="100" height="100" rx="22" fill="#ffffff" />}
        <g clipPath={`url(#${id}c)`}>
          <path d={`M0 0H${100 - off}L0 ${100 - off}Z`} fill="#2642a8" />
          <path d={`M100 ${off}V100H${off}Z`} fill="#1a9ad6" />
        </g>
        <path transform="rotate(-45 50 50)" d={ARROWS} fill="#ffffff" />
      </svg>
    </div>
  );
};

export const LogoWithText: React.FC<{ className?: string; onClick?: () => void; dark?: boolean }> = ({ className = "", onClick, dark = false }) => {
  return (
    <div
      onClick={onClick}
      className={`flex items-center gap-2 sm:gap-2.5 shrink-0 min-w-0 ${onClick ? 'cursor-pointer hover:opacity-85 transition-opacity' : ''} ${className}`}
      title={onClick ? "Về trang chủ" : undefined}
    >
      <Logo size={30} onDark={dark} className="shrink-0 sm:!w-[34px] sm:!h-[34px]" />
      {/* chữ logo: "Med" mực + "Tran" coban; nền tối: "Med" trắng + "Tran" da trời */}
      <div className="flex flex-col justify-center min-w-0">
        <span className={`font-display font-semibold text-lg sm:text-xl tracking-[-0.01em] leading-tight whitespace-nowrap ${dark ? 'text-white' : 'text-slate-900'}`}>
          Med<span className={dark ? 'text-[#1a9ad6]' : 'text-indigo-700'}>Tran</span>
        </span>
        <span className={`hidden sm:block text-[10px] font-medium leading-none whitespace-nowrap tracking-[0.01em] ${dark ? 'text-[#c9d0ea]' : 'text-slate-600'}`}>
          Dịch y văn Anh – Việt
        </span>
      </div>
    </div>
  );
};
