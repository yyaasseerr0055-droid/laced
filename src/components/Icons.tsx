type P = { className?: string };
const base = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export const IconHome = ({ className }: P) => (<svg {...base} className={className}><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10v9.5h13V10" /></svg>);
export const IconBox = ({ className }: P) => (<svg {...base} className={className}><path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z" /><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9" /></svg>);
export const IconBike = ({ className }: P) => (<svg {...base} className={className}><circle cx="6" cy="16.5" r="3.5" /><circle cx="18" cy="16.5" r="3.5" /><path d="M6 16.5 9.5 8H14l4 8.5M9.5 8 8.5 5.5H6.5M11.5 12.5H16" /></svg>);
export const IconBell = ({ className }: P) => (<svg {...base} className={className}><path d="M6 17V11a6 6 0 1 1 12 0v6l1.5 2h-15z" /><path d="M10 21h4" /></svg>);
export const IconPin = ({ className }: P) => (<svg {...base} className={className}><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></svg>);
export const IconPhone = ({ className }: P) => (<svg {...base} className={className}><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2z" /></svg>);
export const IconChat = ({ className }: P) => (<svg {...base} className={className}><path d="M4 5h16v11H9l-5 4z" /></svg>);
export const IconPlus = ({ className }: P) => (<svg {...base} className={className}><path d="M12 5v14M5 12h14" /></svg>);
export const IconSearch = ({ className }: P) => (<svg {...base} className={className}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg>);
export const IconCheck = ({ className }: P) => (<svg {...base} className={className}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>);
export const IconBack = ({ className }: P) => (<svg {...base} className={`${className ?? ""} rtl:rotate-180`}><path d="M15 5 8 12l7 7" /></svg>);
export const IconLock = ({ className }: P) => (<svg {...base} className={className}><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></svg>);
export const IconMap = ({ className }: P) => (<svg {...base} className={className}><path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6z" /><path d="M9 4v14M15 6v14" /></svg>);
