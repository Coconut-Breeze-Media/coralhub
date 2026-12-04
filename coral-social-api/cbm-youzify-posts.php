<?php
/**
 * CBM Youzify profile photo posts.
 *
 * Install as a new Code Snippets PHP snippet without the opening PHP tag.
 * This bridge deliberately accepts public profile posts only. A request that
 * reaches the processing stage is never retried automatically: if PHP exits or
 * the network fails, its request ID must be investigated before a new post.
 * Authenticated users may use this bridge, subject to the activity checks below.
 */

if (!defined('ABSPATH')) {
    exit;
}

function cbm_youzify_test_permission() {
    return is_user_logged_in() && (int) get_current_user_id() > 0;
}

add_action('rest_api_init', function () {
    register_rest_route('coral/v1', '/cbm-youzify/posts', array(
        'methods' => 'POST',
        'permission_callback' => 'cbm_youzify_test_permission',
        'callback' => 'cbm_youzify_create_photo_post',
    ));
    register_rest_route('coral/v1', '/cbm-youzify/posts/status', array(
        'methods' => 'GET',
        'permission_callback' => 'cbm_youzify_test_permission',
        'callback' => 'cbm_youzify_post_status',
    ));
});

function cbm_youzify_post_status(WP_REST_Request $request) {
    $request_id = (string) $request->get_param('request_id');
    if (!preg_match('/\A[a-zA-Z0-9-]{16,80}\z/', $request_id)) {
        return new WP_Error('cbm_invalid_request', 'Invalid post request.', array('status' => 400));
    }
    $user_id = (int) get_current_user_id();
    $record = get_option('cbm_youzify_' . hash('sha256', $user_id . ':' . $request_id));
    if ($record === false) {
        return rest_ensure_response(array('state' => 'absent'));
    }
    if (!is_array($record) || !isset($record['state'], $record['activity_id'])
        || $record['state'] !== 'complete') {
        return rest_ensure_response(array('state' => 'processing'));
    }
    $activity = cbm_youzify_activity_response((int) $record['activity_id'], $user_id);
    if (is_wp_error($activity)) {
        return $activity;
    }
    return rest_ensure_response(array('state' => 'complete', 'activity' => $activity->get_data()));
}

/** Find the actual plugin object without registering its hooks a second time. */
function cbm_youzify_callback_object($hook, $class, $method) {
    global $wp_filter;
    if (!isset($wp_filter[$hook]) || !($wp_filter[$hook] instanceof WP_Hook)) {
        return null;
    }
    foreach ($wp_filter[$hook]->callbacks as $callbacks) {
        foreach ($callbacks as $callback) {
            $fn = $callback['function'];
            if (is_array($fn) && isset($fn[0], $fn[1]) && is_object($fn[0])
                && is_a($fn[0], $class) && $fn[1] === $method) {
                return $fn[0];
            }
        }
    }
    return null;
}

/** Only expose attachments for this test user's own confirmed public posts. */
function cbm_youzify_public_image_urls($activity_id, $user_id) {
    global $wpdb, $bp;
    if (!isset($bp->activity->table_name) || !is_string($bp->activity->table_name)
        || !function_exists('bp_activity_get_meta')) {
        return array();
    }
    $table = $bp->activity->table_name;
    $row = $wpdb->get_row($wpdb->prepare(
        "SELECT user_id, component, type, hide_sitewide, privacy FROM {$table} WHERE id = %d",
        $activity_id
    ));
    if (!$row || (int) $row->user_id !== $user_id || $row->component !== 'activity'
        || $row->type !== 'activity_photo' || (int) $row->hide_sitewide !== 0
        || $row->privacy !== 'public') {
        return array();
    }
    $saved = bp_activity_get_meta($activity_id, 'youzify_attachments', true);
    $urls = array();
    if (is_array($saved)) {
        foreach (array_keys($saved) as $attachment_id) {
            if (!is_numeric($attachment_id) || get_post_type((int) $attachment_id) !== 'attachment'
                || (int) get_post_field('post_author', (int) $attachment_id) !== $user_id) {
                continue;
            }
            $url = wp_get_attachment_url((int) $attachment_id);
            if (is_string($url) && $url !== '') {
                $urls[] = $url;
            }
        }
    }
    return $urls;
}

/** Enrich only successful, already-authorized BuddyPress responses. */
add_filter('rest_post_dispatch', function ($response, $server, $request) {
    if (!cbm_youzify_test_permission() || $request->get_method() !== 'GET'
        || !preg_match('#\A/buddypress/v1/activity(?:/[0-9]+)?\z#', $request->get_route())
        || !($response instanceof WP_REST_Response) || $response->is_error()) {
        return $response;
    }
    $data = $response->get_data();
    if (!is_array($data)) {
        return $response;
    }
    $user_id = (int) get_current_user_id();
    $enrich = function ($item) use ($user_id) {
        if (!is_array($item) || empty($item['id']) || !isset($item['user_id'], $item['type'], $item['component'])
            || (int) $item['user_id'] !== $user_id || $item['type'] !== 'activity_photo'
            || $item['component'] !== 'activity') {
            return $item;
        }
        $urls = cbm_youzify_public_image_urls((int) $item['id'], $user_id);
        if ($urls) {
            $item['image_urls'] = $urls;
        }
        return $item;
    };
    if (isset($data['id'])) {
        $data = $enrich($data);
    } elseif (isset($data[0])) {
        $data = array_map($enrich, $data);
    }
    $response->set_data($data);
    return $response;
}, 10, 3);

/** Return an already-created activity through BuddyPress's normal REST API. */
function cbm_youzify_activity_response($activity_id, $user_id) {
    if (!class_exists('BP_Activity_Activity')) {
        return new WP_Error('cbm_activity_unavailable', 'Activity is unavailable.', array('status' => 503));
    }
    $activity = new BP_Activity_Activity($activity_id);
    if (!$activity->id || (int) $activity->user_id !== $user_id) {
        return new WP_Error('cbm_activity_unavailable', 'The post could not be retrieved.', array('status' => 409));
    }
    $request = new WP_REST_Request('GET', '/buddypress/v1/activity/' . (int) $activity_id);
    $response = rest_do_request($request);
    $data = $response->is_error() ? null : $response->get_data();
    if (!is_array($data) || empty($data['id']) || (int) $data['id'] !== (int) $activity_id
        || !isset($data['user_id']) || (int) $data['user_id'] !== $user_id) {
        // The internal REST lookup may fail even though BuddyPress saved the
        // activity. Confirm only the owner's public photo and its attachments.
        $image_urls = cbm_youzify_public_image_urls($activity_id, $user_id);
        if (!$image_urls) {
            return new WP_Error('cbm_activity_unavailable', 'The post was created but could not be retrieved.', array('status' => 409));
        }
        $date = (string) $activity->date_recorded;
        $data = array(
            'id' => (int) $activity_id,
            'user_id' => $user_id,
            'primary_item_id' => (int) $activity->item_id,
            'secondary_item_id' => (int) $activity->secondary_item_id,
            'component' => (string) $activity->component,
            'type' => (string) $activity->type,
            'title' => '',
            'content' => (string) $activity->content,
            'date' => $date,
            'date_gmt' => $date,
            'link' => function_exists('bp_activity_get_permalink') ? bp_activity_get_permalink($activity_id) : '',
            'user_name' => function_exists('bp_core_get_user_displayname') ? bp_core_get_user_displayname($user_id) : '',
        );
    }
    $data['image_urls'] = cbm_youzify_public_image_urls($activity_id, $user_id);
    return rest_ensure_response($data);
}

/** Create a photo post through the installed Youzify attachment handlers. */
function cbm_youzify_create_photo_post(WP_REST_Request $request) {
    $user_id = (int) get_current_user_id();
    $request_id = (string) $request->get_param('request_id');
    $content = (string) $request->get_param('content');
    if (!$user_id || !preg_match('/\A[a-zA-Z0-9-]{16,80}\z/', $request_id)) {
        return new WP_Error('cbm_invalid_request', 'Invalid post request.', array('status' => 400));
    }
    if (!function_exists('bp_is_active') || !bp_is_active('activity')
        || !function_exists('bp_loggedin_user_id') || (int) bp_loggedin_user_id() !== $user_id
        || (function_exists('bp_is_user_inactive') && bp_is_user_inactive($user_id))) {
        return new WP_Error('cbm_posting_unavailable', 'Posting is unavailable for this account.', array('status' => 403));
    }
    $uploader = cbm_youzify_callback_object('wp_ajax_youzify_upload_wall_attachments', 'Youzify_Attachments', 'upload_attachments');
    $form = cbm_youzify_callback_object('youzify_after_adding_wall_post', 'Youzify_Activity_Form', 'save_meta');
    $validator = cbm_youzify_callback_object('youzify_before_adding_wall_post', 'Youzify_Activity_Form', 'validate');
    if (!$uploader || !$form || !is_callable(array($form, 'activity_post_update'))
        || !$validator || $validator !== $form
        || !is_callable(array($uploader, 'save_attachments'))
        || !function_exists('youzify_get_allowed_extensions')) {
        return new WP_Error('cbm_youzify_unavailable', 'Photo posting is temporarily unavailable.', array('status' => 503));
    }

    $files = $request->get_file_params();
    $images = isset($files['images']) ? $files['images'] : null;
    if (!is_array($images) || !isset($images['name']) || !is_array($images['name'])) {
        return new WP_Error('cbm_invalid_images', 'Choose at least one image.', array('status' => 400));
    }
    $count = count($images['name']);
    $max_count = min(5, max(1, (int) youzify_option('youzify_attachments_max_nbr', 200)));
    if ($count < 1 || $count > $max_count || strlen($content) > 10000) {
        return new WP_Error('cbm_invalid_images', 'The post exceeds the allowed limits.', array('status' => 400));
    }
    $allowed = youzify_get_allowed_extensions('image');
    $limit = min(wp_max_upload_size(), max(1, (int) youzify_option('youzify_attachments_max_size', 10)) * 1048576);
    $valid_files = array();
    for ($i = 0; $i < $count; $i++) {
        if (!isset($images['tmp_name'][$i], $images['error'][$i], $images['size'][$i])
            || (int) $images['error'][$i] !== UPLOAD_ERR_OK
            || !is_uploaded_file($images['tmp_name'][$i])
            || (int) $images['size'][$i] < 1 || (int) $images['size'][$i] > $limit) {
            return new WP_Error('cbm_invalid_image', 'An image could not be uploaded.', array('status' => 400));
        }
        $info = @getimagesize($images['tmp_name'][$i]);
        $mime = is_array($info) && isset($info['mime']) ? $info['mime'] : '';
        $extension = $mime === 'image/jpeg' ? 'jpg' : ($mime === 'image/png' ? 'png' : '');
        if (!$extension || !is_array($allowed) || !in_array($extension, $allowed, true)
            || empty($info[0]) || empty($info[1]) || $info[0] > 10000 || $info[1] > 10000
            || $info[0] * $info[1] > 40000000) {
            return new WP_Error('cbm_invalid_image', 'Only supported JPEG or PNG images are allowed.', array('status' => 400));
        }
        $valid_files[] = array(
            'name' => 'cbm-photo-' . wp_generate_uuid4() . '.' . $extension,
            'type' => $mime,
            'tmp_name' => $images['tmp_name'][$i],
            'error' => UPLOAD_ERR_OK,
            'size' => (int) $images['size'][$i],
        );
    }

    // The unique option name is an atomic lock. It is intentionally never
    // expired automatically: an interrupted request could already be posted.
    $lock_key = 'cbm_youzify_' . hash('sha256', $user_id . ':' . $request_id);
    $fingerprint = hash('sha256', $content . ':' . implode(':', array_map(function ($file) {
        return hash_file('sha256', $file['tmp_name']);
    }, $valid_files)));
    $record = array('state' => 'processing', 'fingerprint' => $fingerprint, 'created' => time());
    if (!add_option($lock_key, $record, '', false)) {
        $existing = get_option($lock_key);
        if (is_array($existing) && isset($existing['fingerprint'])
            && hash_equals($existing['fingerprint'], $fingerprint)
            && isset($existing['state'], $existing['activity_id']) && $existing['state'] === 'complete') {
            return cbm_youzify_activity_response((int) $existing['activity_id'], $user_id);
        }
        return new WP_Error('cbm_post_uncertain', 'This post is already processing or needs review. Check your feed before trying again.', array('status' => 409));
    }

    // Youzify's methods expect its own temporary nonce and form fields.
    // Restore superglobals even when a normal exception occurs. If a plugin
    // terminates PHP, the persistent processing lock prevents an auto retry.
    $old_post = $_POST;
    $old_request = $_REQUEST;
    try {
        $_POST = array(
            'action' => 'youzify_post_update',
            'target' => 'activity',
            'post_type' => 'activity_photo',
            'attachments_number' => $count,
            'status' => wp_slash(wp_kses_post(wp_unslash($content))),
            'content' => wp_slash(wp_kses_post(wp_unslash($content))),
            'item_id' => 0,
            'object' => '',
            'youzify-activity-privacy' => 'public',
        );
        $_POST['security'] = wp_create_nonce('youzify-nonce');
        $_POST['_youzify_wpnonce_post_update'] = wp_create_nonce('youzify_post_update');
        $_REQUEST = $_POST;
        $attachments = array();
        foreach ($valid_files as $file) {
            $uploaded = $uploader->upload_attachments(array('file' => $file));
            if (!is_array($uploaded) || empty($uploaded['original']) || empty($uploaded['real_name'])
                || basename($uploaded['original']) !== $uploaded['original']) {
                return new WP_Error('cbm_post_uncertain', 'The post could not be completed. Check your feed before trying again.', array('status' => 409));
            }
            unset($uploaded['base_url']);
            $attachments[] = wp_slash(wp_json_encode($uploaded));
        }
        $_POST['attachments_files'] = $attachments;
        $_REQUEST = $_POST;
        // Preserve the same pre-publication validation and moderation hooks
        // used by Youzify's legacy AJAX post handler. A callback may terminate
        // the request; in that case the persistent lock remains uncertain.
        do_action('youzify_before_adding_wall_post', true);
        $activity_id = $form->activity_post_update(array(
            'content' => wp_kses_post(wp_unslash($content)),
            'type' => 'activity_photo',
            'user_id' => $user_id,
        ));
        if (!$activity_id || is_wp_error($activity_id)) {
            return new WP_Error('cbm_post_uncertain', 'The post could not be completed. Check your feed before trying again.', array('status' => 409));
        }
        do_action('youzify_after_adding_wall_post', $activity_id);
        $saved = bp_activity_get_meta($activity_id, 'youzify_attachments', true);
        if (!is_array($saved) || count($saved) !== $count) {
            return new WP_Error('cbm_post_uncertain', 'The post may have been created without all images. Check your feed before trying again.', array('status' => 409, 'stage' => 'attachment-meta-count'));
        }
        $attachment_ids = array();
        foreach (array_keys($saved) as $attachment_id) {
            if (!is_numeric($attachment_id)) {
                return new WP_Error('cbm_post_uncertain', 'The post may have been created without all images. Check your feed before trying again.', array('status' => 409, 'stage' => 'attachment-id'));
            }
            if (get_post_type((int) $attachment_id) !== 'attachment') {
                return new WP_Error('cbm_post_uncertain', 'The post may have been created without all images. Check your feed before trying again.', array('status' => 409, 'stage' => 'attachment-type'));
            }
            if ((int) get_post_field('post_author', (int) $attachment_id) !== $user_id) {
                return new WP_Error('cbm_post_uncertain', 'The post may have been created without all images. Check your feed before trying again.', array('status' => 409, 'stage' => 'attachment-author'));
            }
            $attachment_ids[] = (int) $attachment_id;
        }
        // Youzify also registers each attachment in its own media table.
        // Do not mark an operation complete based on activity meta alone.
        global $wpdb, $Youzify_media_table;
        if (!isset($Youzify_media_table) || !is_string($Youzify_media_table)
            || !preg_match('/\A[a-zA-Z0-9_]+\z/', $Youzify_media_table)) {
            return new WP_Error('cbm_post_uncertain', 'The post needs review. Check your feed before trying again.', array('status' => 409));
        }
        $placeholders = implode(',', array_fill(0, count($attachment_ids), '%d'));
        $query = "SELECT COUNT(DISTINCT media_id) FROM {$Youzify_media_table} WHERE item_id = %d AND user_id = %d AND component = %s AND source = %s AND privacy = %s AND media_id IN ({$placeholders})";
        $params = array_merge(array((int) $activity_id, $user_id, 'activity', 'activity_photo', 'public'), $attachment_ids);
        $registered_count = (int) $wpdb->get_var($wpdb->prepare($query, $params));
        if ($registered_count !== $count) {
            return new WP_Error('cbm_post_uncertain', 'The post may have been created without all images. Check your feed before trying again.', array('status' => 409, 'stage' => 'media-registration-count'));
        }
        if (count(cbm_youzify_public_image_urls((int) $activity_id, $user_id)) !== $count) {
            return new WP_Error('cbm_post_uncertain', 'The post may have been created without all images. Check your feed before trying again.', array('status' => 409, 'stage' => 'public-image-url-count'));
        }
        $record['state'] = 'complete';
        $record['activity_id'] = (int) $activity_id;
        update_option($lock_key, $record, false);
        return cbm_youzify_activity_response((int) $activity_id, $user_id);
    } catch (Throwable $error) {
        return new WP_Error('cbm_post_uncertain', 'The post could not be completed. Check your feed before trying again.', array('status' => 409));
    } finally {
        $_POST = $old_post;
        $_REQUEST = $old_request;
    }
}
