import React from 'react';

interface LogoProps {
  className?: string;
  size?: number;
}

export const Logo: React.FC<LogoProps> = ({ className = "", size = 32 }) => {
  return (
    <div className={`relative flex items-center justify-center ${className}`} style={{ width: size, height: size }}>
      <svg
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full"
      >
        {/* Dấu thập y khoa phẳng một màu (mực xanh), giữa là "thấu kính" đọc tài liệu */}
        <path
          d="M35 15C35 12.2386 37.2386 10 40 10H60C62.7614 10 65 12.2386 65 15V35H85C87.7614 35 90 37.2386 90 40V60C90 62.7614 87.7614 65 85 65H65V85C65 87.7614 62.7614 90 60 90H40C37.2386 90 35 87.7614 35 85V65H15C12.2386 65 10 62.7614 10 60V40C10 37.2386 12.2386 35 15 35H35V15Z"
          fill="#2642a8"
        />
        <circle cx="50" cy="50" r="12" fill="white" />
        <circle cx="50" cy="50" r="6.5" fill="#2642a8" />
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
          Medi<span className="text-indigo-700">Tran</span>
        </span>
        <span className="hidden sm:block text-[9px] font-medium text-slate-500 leading-none whitespace-nowrap">
          Medical Translation
        </span>
      </div>
    </div>
  );
};
