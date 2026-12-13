import React from 'react';

interface LogoProps {
  className?: string;
  size?: number;
}

export const Logo: React.FC<LogoProps> = ({ className = "", size = 32 }) => {
  const clipId = `medtran-cross-${React.useId().replace(/:/g, '')}`;
  return (
    <div className={`relative flex items-center justify-center ${className}`} style={{ width: size, height: size }}>
      <svg
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full"
      >
        {/* Chữ thập chia chéo hai màu, hai mũi tên chuyển ngữ */}
        <clipPath id={clipId}><path d="M35 15C35 12.2386 37.2386 10 40 10H60C62.7614 10 65 12.2386 65 15V35H85C87.7614 35 90 37.2386 90 40V60C90 62.7614 87.7614 65 85 65H65V85C65 87.7614 62.7614 90 60 90H40C37.2386 90 35 87.7614 35 85V65H15C12.2386 65 10 62.7614 10 60V40C10 37.2386 12.2386 35 15 35H35V15Z"/></clipPath><g clipPath={`url(#${clipId})`}><path d="M0 0H97L0 97Z" fill="#2642a8"/><path d="M100 3V100H3Z" fill="#1a9ad6"/></g><path transform="rotate(-45 50 50)" d="M30 45V39H56V30L71 45Z M70 55V61H44V70L29 55Z" fill="#fff"/>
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
      {/* v10.6: chữ logo không xuống dòng, không bị cắt đầu chữ trên điện thoại / máy tính bảng */}
      <div className="flex flex-col justify-center min-w-0">
        <span className="font-display font-semibold text-lg sm:text-xl text-slate-800 tracking-tight leading-tight whitespace-nowrap">
          Med<span className="text-indigo-700">Tran</span>
        </span>
        <span className="hidden sm:block text-[9px] font-medium text-slate-500 leading-none whitespace-nowrap">
          Medical Translation
        </span>
      </div>
    </div>
  );
};
