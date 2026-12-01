import type {Role} from './domain';
export interface WorkspaceDestination {label:string;href:string;icon:string;}

/**
 * Permissions a role can hold. Keep in step with kinga_permissions() in migration 011.
 * System roles keep their fixed database access; custom roles are built from these.
 */
export const permissionCatalogue=[
 {id:'orders.manage',label:'Orders',description:'Create and edit orders, mark them delivered and cancel unpaid ones.'},
 {id:'check_ins.manage',label:'Check-ins',description:'Record how check-ins went and reschedule them.'},
 {id:'customers.manage',label:'Customers',description:'Add and edit customer contact and delivery details.'},
 {id:'payments.record',label:'Payments',description:'Record cash, M-PESA and bank payments against orders.'},
 {id:'overview.view',label:'Home figures',description:'See delivered sales and cash collected on Home.'},
 {id:'catalogue.manage',label:'Catalogue & prices',description:'Add products, change prices and photos, manage bundles.'},
 {id:'staff.manage',label:'Staff & roles',description:'Invite staff, change their roles and create custom roles.'},
] as const;
export type Permission=typeof permissionCatalogue[number]['id'];
/** Default permissions of the system roles, as seeded in migration 011. */
export const systemPermissions:Record<string,readonly string[]>={
 admin:permissionCatalogue.map(p=>p.id),
 sales:['orders.manage','check_ins.manage','customers.manage'],
 cashier:['orders.manage','check_ins.manage','customers.manage','payments.record'],
 stock_keeper:[],
 driver:[],
};
export interface Access {role:Role;permissions:readonly string[];}
/** Accept a full access record, or a system role name (its default permissions). */
export const toAccess=(who:Access|Role):Access=>typeof who==='string'?{role:who,permissions:systemPermissions[who]||[]}:who;
export const can=(who:Access|Role,permission:Permission)=>toAccess(who).permissions.includes(permission);
const systemRoles=Object.keys(systemPermissions);
export const isSystemRole=(role:Role)=>systemRoles.includes(role);

/** MVP pages open by permission; parked modules still follow the system role lists in `navigation`. */
const pagePermissions:Record<string,readonly Permission[]>={
 Overview:['overview.view'],
 Orders:['orders.manage','payments.record','check_ins.manage'],
 'Check-ins':['check_ins.manage'],
 Customers:['customers.manage'],
 Settings:['catalogue.manage','staff.manage'],
};
export function canOpen(who:Access|Role,label:string,roles:readonly string[]){
 const access=toAccess(who),needs=pagePermissions[label];
 return needs?needs.some(p=>access.permissions.includes(p)):roles.includes(access.role);
}

export interface CreationAction {id:string;label:string;icon:string;description:string;roles:readonly Role[];permission?:Permission;}
export const creationActions:CreationAction[]=[
 {id:'order',label:'New order',icon:'orders',description:'Create a customer request',roles:['admin','sales','cashier'],permission:'orders.manage'},
 {id:'customer',label:'Customer',icon:'people',description:'Add contact and delivery details',roles:['admin','sales','cashier'],permission:'customers.manage'},
 {id:'batch',label:'Production batch',icon:'batches',description:'Record ingredients and bottled output',roles:['admin','stock_keeper']},
 {id:'purchase',label:'Material receipt',icon:'stock',description:'Record a supplier purchase',roles:['admin','stock_keeper','cashier']},
 {id:'expense',label:'Expense',icon:'purchases',description:'Record an operating cost',roles:['admin','stock_keeper','cashier']},
 {id:'material',label:'Stock material',icon:'stock',description:'Add an ingredient or packaging item',roles:['admin','stock_keeper']},
 {id:'product',label:'Catalogue product',icon:'stock',description:'Add a storefront bottle variant',roles:['admin'],permission:'catalogue.manage'},
 {id:'bundle',label:'Product bundle',icon:'bundles',description:'Configure a bottle pack',roles:['admin'],permission:'catalogue.manage'},
];
/**
 * Trimmed MVP: the client records customers, orders, addresses and check-ins only.
 * Stock, production, purchases and the weekly review stay in the code (and reachable by URL)
 * but are hidden from menus. The stock keeper role has nothing else, so it keeps them.
 */
export const parkedModules:readonly string[]=['Production','Inventory','Purchases & Expenses','Reports'];
const parkedActions:readonly string[]=['batch','purchase','expense','material'];
export const isParked=(role:Role,module:string)=>role!=='stock_keeper'&&parkedModules.includes(module);
export const availableCreationActions=(who:Access|Role)=>{
 const access=toAccess(who);
 return creationActions.filter(action=>(action.permission?access.permissions.includes(action.permission):action.roles.includes(access.role))&&(access.role==='stock_keeper'||!parkedActions.includes(action.id)));
};
export const settingsSections:(WorkspaceDestination&{permission:Permission})[]=[
 {label:'Catalogue & prices',href:'/dashboard/settings/catalogue',icon:'stock',permission:'catalogue.manage'},
 {label:'Bundles',href:'/dashboard/settings/bundles',icon:'bundles',permission:'catalogue.manage'},
 {label:'Staff',href:'/dashboard/settings/staff',icon:'people',permission:'staff.manage'},
 {label:'Roles',href:'/dashboard/settings/roles',icon:'settings',permission:'staff.manage'},
];
export const visibleSettingsSections=(who:Access|Role)=>settingsSections.filter(section=>can(who,section.permission));
export const inventorySections:WorkspaceDestination[]=[
 {label:'Finished bottles',href:'/dashboard/inventory/finished',icon:'stock'},
 {label:'Ingredients',href:'/dashboard/inventory/ingredient',icon:'batches'},
 {label:'Packaging',href:'/dashboard/inventory/packaging',icon:'stock'},
 {label:'Batch stock',href:'/dashboard/inventory/lots',icon:'batches'},
 {label:'Stock movements',href:'/dashboard/inventory/movements',icon:'reports'},
];
export function moduleSections(module:string):WorkspaceDestination[]{return module==='settings'?settingsSections:module==='inventory'?inventorySections:[];}
const home={label:'Home',href:'/dashboard',icon:'home'},orders={label:'Orders',href:'/dashboard/orders',icon:'orders'},checkIns={label:'Check-ins',href:'/dashboard/check-ins',icon:'checkins'},customers={label:'Customers',href:'/dashboard/customers',icon:'people'},settings={label:'Settings',href:'/dashboard/settings',icon:'settings'};
const stockPins=[{label:'Stock',href:'/dashboard/inventory',icon:'stock'},{label:'Production',href:'/dashboard/production',icon:'batches'},{label:'Purchases',href:'/dashboard/purchases',icon:'purchases'}];
/** The first three pages this person can open, in the usual order (Home first for those who see the figures). */
function pins(access:Access):WorkspaceDestination[]{
 if(access.role==='stock_keeper')return stockPins;
 return [home,orders,checkIns,customers,settings].filter(page=>canOpen(access,page.label==='Home'?'Overview':page.label,[])).slice(0,3);
}
/** Andishi's contextual dock: expose the active module without changing default pins. */
export function contextualTabs(who:Access|Role,current?:WorkspaceDestination):WorkspaceDestination[]{
 const visible=pins(toAccess(who));
 if(!current||visible.some(item=>item.href===current.href))return visible;
 return visible.length>=3?[...visible.slice(0,-1),current]:[...visible,current];
}
