package com.apvcode.devx

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.apvcode.devx.ui.chat.ShopBlock
import com.apvcode.devx.ui.theme.DevxColors
import com.apvcode.devx.ui.theme.DevxTheme

/** Debug builds only: draws the devx-shop cards with sample products, to look at them (adb shell am start -n .../.ShopPreviewActivity). */
class ShopPreviewActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val json = """{"products":[
            {"url":"https://www.ebay.com/itm/206145473591","title":"XIAOMI Redmi Buds 6 Play Wireless Bluetooth Headphone","price":"${'$'}22.88","rating":4.9,"reviews":"18.8K","note":"In-ear, 10mm dynamic drivers, brand new, ships from the UK.","image":"https://i.ebayimg.com/images/g/QpQAAeSwPU9puGPf/s-l500.webp"},
            {"url":"https://www.ebay.com/itm/237194862083","title":"Redmi Buds 6 Pro (photo comes from the kept ones)","price":"${'$'}79.50","note":"No image field here: the photo was kept when the product was found."},
            {"url":"https://www.amazon.com/dp/B0DQ18CMLJ","title":"Xiaomi Redmi Buds 8 (Green)","price":"AED 172.66","rating":4.4,"reviews":"1.7K","image":"https://m.media-amazon.com/images/I/51bUI4lcsuL._AC_UY218_.jpg"},
            {"url":"https://www.wildberries.ru/catalog/123456/detail.aspx","title":"Wildberries: no photo, the shop's mark stays","price":"2 499 ₽","rating":4.8,"reviews":"1 200"},
            {"url":"https://www.ozon.ru/product/naushniki-1234567/","title":"Photo that cannot load","price":"3 190 ₽","image":"https://cdn.example/none.jpg"}]}"""
        setContent {
            DevxTheme {
                Column(Modifier.fillMaxSize().background(DevxColors.Bg).statusBarsPadding().padding(16.dp)) {
                    ShopBlock(json)
                }
            }
        }
    }
}
