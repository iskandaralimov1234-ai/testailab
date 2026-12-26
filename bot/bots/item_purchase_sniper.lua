-- Покупка предметов по списку из settings.lua.
local S = require( GetScriptDirectory() .. "/settings" )

local bot = GetBot()
local queue = nil
local nextTry = 0
local nextScroll = 0
local finished = {}

-- Раскладывает предмет на части. owned: что уже куплено раньше и пойдёт в сборку.
local function Expand( item, owned, out )
	local recipes = GetItemComponents( item )
	local parts = recipes ~= nil and recipes[1] or nil
	if parts == nil or next( parts ) == nil then
		out[#out + 1] = item
		return
	end
	for _, part in pairs( parts ) do
		if ( owned[part] or 0 ) > 0 then
			owned[part] = owned[part] - 1
		else
			Expand( part, owned, out )
		end
	end
end

local function BuildQueue()
	-- Если скрипт перезагрузили посреди игры, не покупаем заново то, что уже есть.
	local first = 1
	for i, item in ipairs( S.Items ) do
		if bot:FindItemSlot( item ) >= 0 then first = i + 1 end
	end
	local owned, result = {}, {}
	for i, item in ipairs( S.Items ) do
		if i >= first then
			local parts = {}
			Expand( item, owned, parts )
			for n, part in ipairs( parts ) do
				result[#result + 1] = { name = part, completes = n == #parts and item or nil }
			end
		end
		owned[item] = ( owned[item] or 0 ) + 1
	end
	return result
end

local function Bought( entry )
	table.remove( queue, 1 )
	bot.sniperSecretItem = nil
	if entry.completes ~= nil then finished[entry.completes] = true end
end

local function SellOld()
	if bot:DistanceFromFountain() > 600 then return end
	for _, rule in ipairs( S.Sell ) do
		local slot = finished[rule.after] and bot:FindItemSlot( rule.item ) or -1
		if slot >= 0 then
			bot:ActionImmediate_SellItem( bot:GetItemInSlot( slot ) )
			return
		end
	end
end

local function BuyScroll()
	if DotaTime() < 180 or GameTime() < nextScroll or bot:FindItemSlot( "item_tpscroll" ) >= 0 then return end
	if bot:GetGold() < GetItemCost( "item_tpscroll" ) then return end
	nextScroll = GameTime() + 90
	bot:ActionImmediate_PurchaseItem( "item_tpscroll" )
end

function ItemPurchaseThink()
	if GameTime() < nextTry then return end
	nextTry = GameTime() + 0.3

	queue = queue or BuildQueue()
	SellOld()
	BuyScroll()

	local entry = queue[1]
	if entry == nil then
		bot:SetNextItemPurchaseValue( 0 )
		return
	end

	local cost = GetItemCost( entry.name )
	bot:SetNextItemPurchaseValue( cost )
	if bot:GetGold() < cost then
		bot.sniperSecretItem = nil
		return
	end

	local buyer = bot
	if IsItemPurchasedFromSecretShop( entry.name ) and bot:DistanceFromSecretShop() > 0 then
		-- Отправляем курьера, купит он, когда долетит.
		bot.sniperSecretItem = entry.name
		buyer = bot.sniperCourier
		if buyer == nil or buyer:DistanceFromSecretShop() > 0 then return end
	end

	local result = buyer:ActionImmediate_PurchaseItem( entry.name )
	if result == PURCHASE_ITEM_SUCCESS then
		Bought( entry )
	elseif result == PURCHASE_ITEM_INVALID_ITEM_NAME or result == PURCHASE_ITEM_DISALLOWED_ITEM then
		-- Предмет убрали из игры или запретили: пропускаем, чтобы не застрять.
		print( "[bot] пропускаю предмет " .. entry.name )
		Bought( entry )
	else
		nextTry = GameTime() + 2
	end
end
