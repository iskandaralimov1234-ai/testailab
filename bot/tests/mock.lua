-- Имитация куска API ботов Доты. Опечатка в имени функции или константы даёт ошибку.
local M = { now = 0, units = {}, heroes = {}, taken = {}, mode = 1, log = {} }

local API = {}
M.API = API
local function const( names, value )
	for name in names:gmatch( "%S+" ) do API[name] = value or name end
end
for k, v in pairs( { TEAM_RADIANT = 2, TEAM_DIRE = 3, LANE_TOP = 1, LANE_MID = 2, LANE_BOT = 3,
	GAMEMODE_1V1MID = 21, GAMEMODE_MO = 11, BOT_MODE_DESIRE_NONE = 0, BOT_MODE_DESIRE_VERYLOW = 0.1,
	BOT_MODE_DESIRE_HIGH = 0.75, BOT_MODE_DESIRE_VERYHIGH = 0.9 } ) do API[k] = v end
const( "BOT_MODE_NONE BOT_MODE_RETREAT BOT_MODE_LANING DAMAGE_TYPE_PHYSICAL DAMAGE_TYPE_MAGICAL UNIT_LIST_ENEMY_HEROES UNIT_LIST_ALLIED_CREEPS UNIT_LIST_ENEMY_CREEPS TOWER_MID_1" )
const( "COURIER_STATE_DEAD COURIER_STATE_AT_BASE COURIER_STATE_IDLE COURIER_STATE_RETURNING_TO_BASE COURIER_STATE_MOVING" )
const( "COURIER_ACTION_RETURN_STASH_ITEMS COURIER_ACTION_TAKE_AND_TRANSFER_ITEMS COURIER_ACTION_SECRET_SHOP COURIER_ACTION_TRANSFER_ITEMS" )
const( "PURCHASE_ITEM_SUCCESS PURCHASE_ITEM_INVALID_ITEM_NAME PURCHASE_ITEM_DISALLOWED_ITEM PURCHASE_ITEM_INSUFFICIENT_GOLD" )

function API.Vector( x, y, z ) return { x = x, y = y, z = z or 0 } end
local function dist( a, b ) return math.sqrt( ( a.x - b.x ) ^ 2 + ( a.y - b.y ) ^ 2 ) end
M.dist = dist
function API.GetTeam() return M.team or 2 end
function API.GetOpposingTeam() return M.team == 3 and 2 or 3 end
function API.GameTime() return M.now + 90 end
function API.DotaTime() return M.now end
function API.GetGameMode() return M.mode end
function API.GetBot() return M.bot end
function API.GetTeamPlayers( team ) return team == 2 and { 0, 1, 2, 3, 4 } or { 5, 6, 7, 8, 9 } end
function API.IsPlayerBot( id ) return id ~= M.human end
function API.IsPlayerInHeroSelectionControl() return true end
function API.GetSelectedHeroName( id ) return M.taken[id] or "" end
function API.SelectHero( id, hero ) M.taken[id] = hero end
function API.RandomInt( a, b ) return math.random( a, b ) end
function API.GetUnitToUnitDistance( a, b ) return dist( a.pos, b.pos ) end
function API.GetUnitToLocationDistance( a, l ) return dist( a.pos, l ) end
function API.GetUnitList( list )
	local r, own = {}, list == "UNIT_LIST_ALLIED_CREEPS"
	for _, u in ipairs( M.units ) do
		if u.hp > 0 and ( u.team == API.GetTeam() ) == own and u[list == "UNIT_LIST_ENEMY_HEROES" and "hero" or "creep"] then r[#r + 1] = u end
	end
	return r
end
-- Башня мида: юнит с полем mid. Разрушенную игра не отдаёт.
function API.GetTower( team, which )
	if which ~= "TOWER_MID_1" and which ~= 3 then error( "не та башня", 2 ) end
	for _, u in ipairs( M.units ) do if u.mid and u.team == team and u.hp > 0 then return u end end
end
M.deaths = {}
function API.GetHeroDeaths( id ) return M.deaths[id] or 0 end
function API.GetLaneFrontLocation( _, _, delta ) return { x = delta, y = 0, z = 0 } end
API.COSTS = nil
M.recipes = {
	item_magic_wand = { "item_branches", "item_branches", "item_magic_stick", "item_recipe_magic_wand" },
	item_wraith_band = { "item_slippers", "item_circlet", "item_recipe_wraith_band" },
	item_power_treads = { "item_boots", "item_gloves", "item_belt_of_strength" },
	item_dragon_lance = { "item_ogre_axe", "item_boots_of_elves" },
	item_force_staff = { "item_staff_of_wizardry", "item_fluffy_hat", "item_recipe_force_staff" },
	item_hurricane_pike = { "item_dragon_lance", "item_force_staff", "item_recipe_hurricane_pike" },
	item_maelstrom = { "item_mithril_hammer", "item_javelin" },
	item_mjollnir = { "item_maelstrom", "item_hyperstone", "item_recipe_mjollnir" },
}
function API.GetItemComponents( item ) return M.recipes[item] and { M.recipes[item] } or {} end
function API.GetItemCost() return 100 end
function API.IsItemPurchasedFromSecretShop( item ) return item == "item_hyperstone" end
M.courierState = "COURIER_STATE_AT_BASE"
function API.GetCourierState() return M.courierState end
function API.GetCourier( i ) return i == 0 and M.courier or nil end

local Unit = {}
Unit.__index = function( _, key )
	local method = rawget( Unit, key )
	-- Поля с маленькой буквы бот хранит сам, а неизвестный метод означает опечатку.
	if method == nil and type( key ) == "string" and key:match( "^%u" ) then error( "нет метода " .. key, 2 ) end
	return method
end
M.Unit = Unit
function M.NewUnit( t )
	t.pos = t.pos or { x = 0, y = 0, z = 0 }
	t.hp = t.hp or 550
	t.maxhp = t.maxhp or t.hp
	t.mana, t.maxmana = t.mana or 300, t.maxmana or 300
	t.dmg, t.range, t.items, t.abilities, t.gold = t.dmg or 20, t.range or 100, t.items or {}, t.abilities or {}, t.gold or 0
	t.lastAttack = -100
	t.actions = {}
	setmetatable( t, Unit )
	M.units[#M.units + 1] = t
	return t
end
local function getter( name, field ) Unit[name] = function( self ) return self[field] end end
getter( "GetHealth", "hp" ) getter( "GetMaxHealth", "maxhp" ) getter( "GetMana", "mana" ) getter( "GetMaxMana", "maxmana" )
getter( "GetAttackDamage", "dmg" ) getter( "GetAttackRange", "range" ) getter( "GetLocation", "pos" ) getter( "GetGold", "gold" )
getter( "GetAttackTarget", "target" ) getter( "GetPlayerID", "player" )
function Unit:CanBeSeen() return not self.hidden end
function Unit:IsInvulnerable() return self.glyph == true end
for name, value in pairs( { IsNull = false, IsAttackImmune = false, IsMagicImmune = false,
	IsIllusion = false, IsChanneling = false, IsUsingAbility = false, IsCastingAbility = false, IsSilenced = false, IsStunned = false,
	IsHexed = false, IsInvisible = false, GetHealthRegen = 2, GetAttackPoint = 0.17, GetAttackProjectileSpeed = 3000,
	GetBaseDamageVariance = 3, GetAssignedLane = 2 } ) do Unit[name] = function() return value end end
function Unit:IsAlive() return self.hp > 0 end
function Unit:IsHero() return self.hero == true end
function Unit:GetLevel() return self.level or 1 end
function Unit:GetSecondsPerAttack() return self.hero and 1.7 or 1.0 end
function Unit:GetActualIncomingDamage( d ) return d * ( self.hero and 0.75 or 0.9 ) end
function Unit:GetLastAttackTime() return self.lastAttack end
function Unit:GetActiveMode() return self.mode or "BOT_MODE_LANING" end
function Unit:WasRecentlyDamagedByAnyHero() return self.hurtByHero or false end
function Unit:WasRecentlyDamagedByTower() return self.hurtByTower or false end
function Unit:HasModifier( name ) return self.modifier == name end
function Unit:GetVelocity() return self.velocity or { x = 0, y = 0, z = 0 } end
function Unit:GetBaseMovementSpeed() return 300 end
function Unit:GetCurrentMovementSpeed() return self.speed or 300 end
function Unit:GetExtrapolatedLocation() return self.pos end
function Unit:DistanceFromFountain() return dist( self.pos, { x = -6619, y = -6336 } ) end
function Unit:DistanceFromSecretShop() return self.shopDistance or 3000 end
function Unit:SetTarget() end
function Unit:SetNextItemPurchaseValue( v ) self.nextItem = v end
function Unit:GetStashValue() return self.stash or 0 end
function Unit:GetCourierValue() return self.courierValue or 0 end
function Unit:FindItemSlot( item ) for i, v in ipairs( self.items ) do if v == item then return i - 1 end end return -1 end
function Unit:GetItemInSlot( slot ) return self.items[slot + 1] end
function Unit:ActionImmediate_SellItem( item ) table.remove( self.items, self:FindItemSlot( item ) + 1 ) end
function Unit:ActionImmediate_Courier( _, action ) M.log[#M.log + 1] = action end
function Unit:ActionImmediate_PurchaseItem( item )
	if M.banned == item then return "PURCHASE_ITEM_INVALID_ITEM_NAME" end
	if M.bot.gold < 100 then return "PURCHASE_ITEM_INSUFFICIENT_GOLD" end
	M.bot.gold = M.bot.gold - 100
	M.log[#M.log + 1] = item
	return "PURCHASE_ITEM_SUCCESS"
end
local function near( self, radius, enemies, test )
	if radius >= 1600 then error( "радиус должен быть меньше 1600", 3 ) end
	local r = {}
	for _, u in ipairs( M.units ) do
		if u ~= self and u.hp > 0 and test( u ) and ( u.team ~= self.team ) == enemies and dist( u.pos, self.pos ) <= radius then r[#r + 1] = u end
	end
	table.sort( r, function( a, b ) return dist( a.pos, self.pos ) < dist( b.pos, self.pos ) end )
	return r
end
function Unit:GetNearbyHeroes( r, e ) return near( self, r, e, function( u ) return u.hero end ) end
function Unit:GetNearbyLaneCreeps( r, e ) return near( self, r, e, function( u ) return u.creep end ) end
function Unit:GetNearbyTowers( r, e ) return near( self, r, e, function( u ) return u.tower end ) end
function Unit:FindAoELocation() return { count = M.aoe or 0, targetloc = { x = 300, y = 0, z = 0 } } end
local function action( name ) Unit[name] = function( self, a, b ) self.action = { name, a, b, fresh = true } self.actions[#self.actions + 1] = self.action end end
for name in ( "Action_AttackUnit Action_MoveToLocation Action_UseAbility Action_UseAbilityOnEntity Action_UseAbilityOnLocation" ):gmatch( "%S+" ) do action( name ) end

-- Способности
local Ability = {}
Ability.__index = function( _, key ) return rawget( Ability, key ) or error( "нет метода способности " .. tostring( key ), 2 ) end
function M.NewAbility( name, t )
	t = t or {}
	return setmetatable( { name = name, charges = t.charges or 0, level = t.level or 0, max = t.max or 4, ready = t.ready ~= false, damage = t.damage or 0,
		range = t.range or 1800, talent = t.talent or false, minHero = t.minHero or 1 }, Ability )
end
function Ability:GetName() return self.name end
function Ability:GetLevel() return self.level end
function Ability:IsTrained() return self.level > 0 end
function Ability:IsFullyCastable() return self.level > 0 and self.ready end
function Ability:IsPassive() return false end
function Ability:IsHidden() return false end
function Ability:IsTalent() return self.talent end
function Ability:GetCastRange() return self.range end
function Ability:GetCastPoint() return 0.3 end
-- Как в новых версиях игры: урон лежит в особых значениях.
function Ability:GetAbilityDamage() return 0 end
function Ability:GetSpecialValueInt( key ) return key == "damage" and self.damage or 0 end
function Ability:GetCurrentCharges() return self.charges or 0 end
function Ability:CanAbilityBeUpgraded()
	local need = self.minHero
	if self.name == "sniper_assassinate" then need = 6 * ( self.level + 1 )
	elseif not self.talent then need = 2 * self.level + 1 end
	return self.level < self.max and M.bot:GetLevel() >= need
end
function Unit:GetAbilityByName( name ) for _, a in ipairs( self.abilities ) do if a.name == name then return a end end end
function Unit:GetAbilityInSlot( slot ) return self.abilities[slot + 1] end
function Unit:GetAbilityPoints() return self.points or 0 end
function Unit:ActionImmediate_LevelAbility( name )
	local a = self:GetAbilityByName( name )
	assert( a:CanAbilityBeUpgraded(), "нельзя прокачать " .. name )
	a.level, self.points = a.level + 1, self.points - 1
	M.log[#M.log + 1] = name
end

-- Каждый файл бота живёт в своей области видимости, как в игре.
local LUA = {}
for name in ( "ipairs pairs next math table string print tostring tonumber type error assert setmetatable" ):gmatch( "%S+" ) do LUA[name] = _G[name] end
function M.Load( file )
	local env, loaded = {}, {}
	setmetatable( env, { __index = function( _, key )
		local v = LUA[key]
		if v == nil and not ( M.missing ~= nil and M.missing[key] ) then v = API[key] end
		if v == nil and M.missing ~= nil and M.missing[key] then return nil end
		if v == nil then error( "неизвестное имя " .. tostring( key ), 2 ) end
		return v
	end } )
	env.GetScriptDirectory = function() return BOTS_DIR end
	env.require = function( path )
		if path:match( "/settings$" ) and loaded[path] == nil then
			loaded[path] = setfenv( assert( loadfile( path .. ".lua" ) ), env )()
			if M.brain ~= nil then loaded[path].UseBrain = M.brain end
			if M.duel ~= nil then loaded[path].UseDuelBrain = M.duel end
		end
		if path:match( "/duel_weights$" ) and M.weights ~= nil then return M.weights end
		if loaded[path] == nil then loaded[path] = setfenv( assert( loadfile( path .. ".lua" ) ), env )() end
		return loaded[path]
	end
	setfenv( assert( loadfile( BOTS_DIR .. "/" .. file .. ".lua" ) ), env )()
	return env
end
function M.Reset()
	M.now, M.units, M.taken, M.log, M.mode, M.team = 100, {}, {}, {}, 1, 2
	M.deaths = {}
	M.human, M.banned, M.aoe, M.courierState = nil, nil, nil, "COURIER_STATE_AT_BASE"
	M.bot = M.NewUnit( { hero = true, team = 2, player = 0, hp = 600, range = 550, dmg = 45, pos = { x = -500, y = 0, z = 0 } } )
	M.courier = M.NewUnit( { team = 2, player = 0, pos = { x = -6600, y = -6300, z = 0 } } )
	return M.bot
end
return M
