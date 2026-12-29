-- Общие функции для всех файлов бота.
local U = {}

local FOUNTAIN = {
	[TEAM_RADIANT] = Vector( -6619, -6336, 384 ),
	[TEAM_DIRE] = Vector( 6928, 6372, 392 ),
}

function U.Fountain()
	return FOUNTAIN[GetTeam()]
end

function U.EnemyFountain()
	return FOUNTAIN[GetOpposingTeam()]
end

-- Первая башня мида этой команды. Если игра не знает имени константы, берём её номер.
function U.MidTower( team )
	local tower = GetTower( team, TOWER_MID_1 or 3 )
	if tower ~= nil and not tower:IsNull() then return tower end
end

function U.IsValid( unit )
	return unit ~= nil and not unit:IsNull() and unit:CanBeSeen() and unit:IsAlive()
end

function U.CanAttack( unit )
	return U.IsValid( unit ) and not unit:IsInvulnerable() and not unit:IsAttackImmune()
end

function U.CanCast( unit )
	return U.IsValid( unit ) and not unit:IsInvulnerable() and not unit:IsMagicImmune()
end

function U.HP( unit )
	return unit:GetHealth() / math.max( 1, unit:GetMaxHealth() )
end

function U.Mana( unit )
	return unit:GetMana() / math.max( 1, unit:GetMaxMana() )
end

function U.Distance( a, b )
	local dx, dy = a.x - b.x, a.y - b.y
	return math.sqrt( dx * dx + dy * dy )
end

-- Точка на расстоянии dist от from в сторону to.
function U.Towards( from, to, dist )
	local d = U.Distance( from, to )
	if d < 1 then return from end
	local k = dist / d
	return Vector( from.x + ( to.x - from.x ) * k, from.y + ( to.y - from.y ) * k, from.z )
end

-- Герои рядом. Радиус в API должен быть меньше 1600.
function U.Heroes( bot, radius, enemies )
	local result = {}
	for _, hero in ipairs( bot:GetNearbyHeroes( math.min( radius, 1599 ), enemies, BOT_MODE_NONE ) or {} ) do
		-- IsIllusion у врагов всегда false: распознать чужую иллюзию игра не даёт.
		if U.IsValid( hero ) and not hero:IsIllusion() then result[#result + 1] = hero end
	end
	return result
end

function U.IsBusy( bot )
	return bot:IsChanneling() or bot:IsUsingAbility() or bot:IsCastingAbility()
end

-- Сколько ещё ждать до следующего выстрела.
function U.AttackCooldown( bot )
	return math.max( 0, bot:GetLastAttackTime() + bot:GetSecondsPerAttack() - bot:GetAttackPoint() - GameTime() )
end

-- Через сколько секунд наш выстрел попадёт в цель.
function U.TimeToHit( bot, target )
	local speed = math.max( bot:GetAttackProjectileSpeed(), 1 )
	return U.AttackCooldown( bot ) + bot:GetAttackPoint() + GetUnitToUnitDistance( bot, target ) / speed
end

-- Урон, который цель получит за time секунд от крипов рядом.
function U.CreepDamageSoon( target, attackers, time )
	local total = 0
	for _, creep in ipairs( attackers ) do
		if U.IsValid( creep ) and creep:GetAttackTarget() == target then
			local perHit = target:GetActualIncomingDamage( creep:GetAttackDamage(), DAMAGE_TYPE_PHYSICAL )
			total = total + perHit * time / math.max( creep:GetSecondsPerAttack(), 0.1 )
		end
	end
	return total
end

-- Быстрая замена гиперболического тангенса для сетей, как в train/net.js.
function U.Squash( v )
	if v >= 3 then return 1 elseif v <= -3 then return -1 end
	return v * ( 27 + v * v ) / ( 27 + 9 * v * v )
end

function U.RememberShrapnel( bot, ability, location )
	bot.lastShrapnel = GameTime()
	bot.shrapnelZones = bot.shrapnelZones or {}
	table.insert( bot.shrapnelZones, { location = location, radius = 375 + 25 * ability:GetLevel(), to = GameTime() + 11.5 } )
end

-- Урон ульты. В новых версиях игры он лежит в особых значениях, а GetAbilityDamage может вернуть ноль.
function U.UltDamage( ability )
	return math.max( ability:GetAbilityDamage(), ability:GetSpecialValueInt( "damage" ) )
end

return U
