import React from 'react';

export default function TelegramIcon({className = 'h-6 w-6 flex-shrink-0'}: {className?: string}) {
  return <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <circle cx="12" cy="12" r="12" fill="#229ED9" />
    <path fill="#fff" d="m5.2 11.6 12.9-5c.6-.2 1 .2.8.9l-2.2 10.3c-.2.7-.6.9-1.2.5l-3.4-2.5-1.6 1.6c-.2.2-.4.4-.7.4l.2-3.5 6.3-5.7c.3-.3-.1-.4-.4-.2l-7.8 4.9-3.4-1.1c-.7-.2-.7-.6.5-.6Z" />
  </svg>;
}
